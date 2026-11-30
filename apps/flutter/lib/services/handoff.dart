import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

import 'graphql.dart';
import 'session.dart';

/// Traspaso web → app instalada.
///
///  · Servidor local (sólo 127.0.0.1) para que la web detecte que el POS está instalado y abierto
///    (`GET /ping`) y le pase un código de un solo uso (`POST /handoff`) que se canjea por una sesión propia.
///  · Esquema `kiosbs://handoff?code=…` registrado en el sistema para abrir la app cuando está cerrada.
class HandoffService {
  HandoffService(this.session);
  final Session session;

  static const ports = [47820, 47821, 47822, 47823, 47824];
  static const scheme = 'kiosbs';
  HttpServer? _server;

  Set<String> get _origins {
    String? origin(String url) {
      final u = Uri.tryParse(url);
      return u == null || !u.hasAuthority ? null : '${u.scheme}://${u.authority}';
    }

    return {
      origin(session.adminUrl),
      origin(kDefaultAdminUrl),
      origin(session.apiUrl),
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    }.whereType<String>().toSet();
  }

  Future<void> start() async {
    for (final port in ports) {
      try {
        _server = await HttpServer.bind(InternetAddress.loopbackIPv4, port);
        _server!.listen(_handle, onError: (_) {});
        return;
      } on SocketException {
        continue; // puerto ocupado (otra instancia): prueba el siguiente
      }
    }
  }

  void stop() => _server?.close(force: true);

  void _cors(HttpRequest req, bool allowed) {
    final h = req.response.headers;
    final origin = req.headers.value('origin');
    if (allowed && origin != null) {
      h.set('Access-Control-Allow-Origin', origin);
      h.set('Vary', 'Origin');
      h.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      h.set('Access-Control-Allow-Headers', 'Content-Type');
      h.set('Access-Control-Allow-Private-Network', 'true');
      h.set('Access-Control-Max-Age', '600');
    }
  }

  Future<void> _json(HttpRequest req, int status, Map<String, Object?> body) async {
    req.response
      ..statusCode = status
      ..headers.contentType = ContentType.json
      ..write(jsonEncode(body));
    await req.response.close();
  }

  Future<void> _handle(HttpRequest req) async {
    try {
      // Defensa contra DNS rebinding: sólo se atiende si el Host es el loopback.
      final host = (req.headers.host ?? '').toLowerCase();
      if (host != '127.0.0.1' && host != 'localhost') {
        req.response.statusCode = 421;
        await req.response.close();
        return;
      }
      // Un navegador siempre envía Origin: debe ser el admin. Sin Origin = cliente local (otra instancia de la app).
      final origin = req.headers.value('origin');
      final allowed = origin == null || _origins.contains(origin);
      _cors(req, allowed);
      if (!allowed) return await _json(req, 403, {'ok': false, 'error': 'Origen no permitido'});
      if (req.method == 'OPTIONS') {
        req.response.statusCode = 204;
        await req.response.close();
        return;
      }
      if (req.method == 'GET' && req.uri.path == '/ping') {
        return await _json(req, 200, {'app': 'kio-sbs-pos', 'version': kAppVersion, 'loggedIn': session.loggedIn && !session.expired});
      }
      if (req.method == 'POST' && req.uri.path == '/handoff') {
        final body = jsonDecode(await utf8.decoder.bind(req).join().timeout(const Duration(seconds: 5)));
        final code = body is Map ? '${body['code'] ?? ''}' : '';
        await redeem(code);
        return await _json(req, 200, {'ok': true});
      }
      await _json(req, 404, {'ok': false, 'error': 'No encontrado'});
    } on GqlException catch (e) {
      await _json(req, 401, {'ok': false, 'error': e.message});
    } catch (e) {
      try {
        await _json(req, 400, {'ok': false, 'error': '$e'});
      } catch (_) {}
    }
  }

  /// Canjea el código por una sesión en este equipo (si ya había otra empresa se limpia la base local).
  Future<void> redeem(String code) async {
    if (!RegExp(r'^[a-f0-9]{48}$').hasMatch(code)) throw GqlException('Código de traspaso no válido');
    await session.loginWithHandoff(code);
  }

  /// Si ya hay una instancia abierta, le reenvía el código y devuelve true (esta instancia debe cerrarse).
  static Future<bool> forwardToRunning(String code) async {
    for (final port in ports) {
      try {
        final r = await http
            .post(Uri.parse('http://127.0.0.1:$port/handoff'), headers: {'Content-Type': 'application/json'}, body: jsonEncode({'code': code}))
            .timeout(const Duration(seconds: 4));
        if (r.statusCode == 200) return true;
      } catch (_) {
        continue;
      }
    }
    return false;
  }

  /// Código de un enlace `kiosbs://handoff?code=…` recibido como argumento al arrancar.
  static String? codeFromArgs(List<String> args) {
    for (final a in args) {
      final u = Uri.tryParse(a);
      if (u != null && u.scheme == scheme) return u.queryParameters['code'];
    }
    return null;
  }

  /// Registra el esquema `kiosbs://` para el usuario actual (sin permisos de administrador). Idempotente.
  Future<void> registerScheme() async {
    try {
      final exe = Platform.resolvedExecutable;
      if (await session.db.getMeta('proto:exe') == exe) return;
      if (Platform.isLinux) {
        final home = Platform.environment['HOME'];
        if (home == null) return;
        final dir = Directory('$home/.local/share/applications')..createSync(recursive: true);
        File('${dir.path}/kio-sbs.desktop').writeAsStringSync(
          '[Desktop Entry]\nType=Application\nName=KIO SBS\nComment=Punto de venta KIO SBS\nExec="$exe" %u\nTerminal=false\nCategories=Office;\nMimeType=x-scheme-handler/$scheme;\n',
        );
        await Process.run('xdg-mime', ['default', 'kio-sbs.desktop', 'x-scheme-handler/$scheme']);
        await Process.run('update-desktop-database', ['${dir.path}']);
      } else if (Platform.isWindows) {
        const base = r'HKCU\Software\Classes\kiosbs';
        Future<void> reg(List<String> a) => Process.run('reg', ['add', ...a, '/f']);
        await reg([base, '/ve', '/d', 'URL:KIO SBS']);
        await reg([base, '/v', 'URL Protocol', '/d', '']);
        await reg(['$base\\shell\\open\\command', '/ve', '/d', '"$exe" "%1"']);
      } else {
        return;
      }
      await session.db.setMeta('proto:exe', exe);
    } catch (_) {/* no bloquea el arranque */}
  }
}
