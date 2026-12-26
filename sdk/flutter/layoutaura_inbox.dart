/// LayoutAura Inbox SDK for Flutter (Dart) — v2.1.0
/// Drop this single file into `lib/` (depends only on `http` and optional `webview_flutter`).
/// Direct download:
///   https://cdn.jsdelivr.net/gh/layoutaura/inbox@main/sdk/flutter/layoutaura_inbox.dart

import 'dart:convert';
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:webview_flutter/webview_flutter.dart';

class LayoutAuraNotification {
  final String id;
  final String type;
  final String title;
  final String body;
  final String badge;
  final String url;
  final bool read;
  final bool pinned;
  final bool archived;
  final String createdAt;

  const LayoutAuraNotification({
    required this.id,
    required this.type,
    required this.title,
    required this.body,
    required this.badge,
    required this.url,
    required this.read,
    required this.pinned,
    required this.archived,
    required this.createdAt,
  });

  factory LayoutAuraNotification.fromJson(Map<String, dynamic> j) => LayoutAuraNotification(
        id: (j['id'] ?? '').toString(),
        type: (j['type'] ?? 'alert').toString(),
        title: (j['title'] ?? '').toString(),
        body: (j['body'] ?? '').toString(),
        badge: (j['badge'] ?? '').toString(),
        url: (j['url'] ?? '').toString(),
        read: j['read'] == true,
        pinned: j['pinned'] == true,
        archived: j['archived'] == true,
        createdAt: (j['created_at'] ?? '').toString(),
      );
}

class LayoutAuraFeedResponse {
  final int unread;
  final bool hasMore;
  final String? nextCursor;
  final List<LayoutAuraNotification> items;

  const LayoutAuraFeedResponse({
    required this.unread,
    required this.hasMore,
    required this.nextCursor,
    required this.items,
  });
}

class LayoutAuraInboxClient {
  final String clientId;
  final String userId;
  final String platform;
  final String userHash;
  final String apiBase;

  const LayoutAuraInboxClient({
    required this.clientId,
    this.userId = '',
    this.platform = 'android',
    this.userHash = '',
    this.apiBase = 'https://layoutaura.com/api',
  });

  String get _base => apiBase.endsWith('/') ? apiBase.substring(0, apiBase.length - 1) : apiBase;

  /// Hosted embed URL for WebViewWidget
  Uri embedUri({String theme = 'light', String accent = ''}) {
    final origin = _base.replaceAll(RegExp(r'/api$'), '');
    final params = <String, String>{
      'client_id': clientId,
      'platform': platform,
      'theme': theme,
      if (userId.isNotEmpty) 'user_id': userId,
      if (userHash.isNotEmpty) 'user_hash': userHash,
      if (accent.isNotEmpty) 'accent': accent,
    };
    return Uri.parse('$origin/embed/inbox').replace(queryParameters: params);
  }

  /// Fetch paginated notifications from LayoutAura 7-Day DB
  Future<LayoutAuraFeedResponse> fetchFeed({
    String tab = 'all',
    String cursor = '',
    int limit = 20,
  }) async {
    final params = <String, String>{
      'client_id': clientId,
      'platform': platform,
      'tab': tab,
      'limit': limit.toString(),
      if (userId.isNotEmpty) 'user_id': userId,
      if (userHash.isNotEmpty) 'user_hash': userHash,
      if (cursor.isNotEmpty) 'cursor': cursor,
    };
    final uri = Uri.parse('$_base/inbox/feed').replace(queryParameters: params);
    final res = await http.get(uri);
    if (res.statusCode >= 400) {
      throw Exception('LayoutAura feed failed: ${res.statusCode}');
    }
    final data = jsonDecode(res.body) as Map<String, dynamic>;
    final rawItems = (data['items'] as List<dynamic>? ?? []);
    return LayoutAuraFeedResponse(
      unread: (data['unread'] as num?)?.toInt() ?? 0,
      hasMore: data['has_more'] == true,
      nextCursor: data['next_cursor']?.toString(),
      items: rawItems.map((e) => LayoutAuraNotification.fromJson(e as Map<String, dynamic>)).toList(),
    );
  }

  /// Persist state action: read | unread | archive | unarchive | delete | snooze
  Future<bool> setState(String id, String action, {int? hours}) async {
    final payload = <String, dynamic>{
      'client_id': clientId,
      'user_id': userId,
      'id': id,
      'action': action,
      if (userHash.isNotEmpty) 'user_hash': userHash,
      if (hours != null) 'hours': hours,
    };
    final res = await http.post(
      Uri.parse('$_base/inbox/state'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode(payload),
    );
    return res.statusCode >= 200 && res.statusCode < 300;
  }

  Future<bool> markRead([String id = 'all']) => setState(id, 'read');
  Future<bool> markUnread(String id) => setState(id, 'unread');
  Future<bool> archive([String id = 'all']) => setState(id, 'archive');
  Future<bool> snooze(String id, {int hours = 1}) => setState(id, 'snooze', hours: hours);
  Future<bool> delete(String id) => setState(id, 'delete');
}

/// Drop-in WebView widget displaying the live SSE inbox
class LayoutAuraInboxWebView extends StatefulWidget {
  final LayoutAuraInboxClient client;
  final String theme;
  final String accent;

  const LayoutAuraInboxWebView({
    super.key,
    required this.client,
    this.theme = 'light',
    this.accent = '',
  });

  @override
  State<LayoutAuraInboxWebView> createState() => _LayoutAuraInboxWebViewState();
}

class _LayoutAuraInboxWebViewState extends State<LayoutAuraInboxWebView> {
  late final WebViewController _controller;

  @override
  void initState() {
    super.initState();
    _controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..loadRequest(widget.client.embedUri(theme: widget.theme, accent: widget.accent));
  }

  @override
  Widget build(BuildContext context) => WebViewWidget(controller: _controller);
}
