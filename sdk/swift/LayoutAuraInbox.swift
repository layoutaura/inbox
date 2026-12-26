//
// LayoutAuraInbox.swift — v2.1.0
// Drop this single file into your Xcode / SwiftUI project (zero dependencies!).
// Direct download:
//   https://cdn.jsdelivr.net/gh/layoutaura/inbox@main/sdk/swift/LayoutAuraInbox.swift
//

import Foundation
import SwiftUI
import WebKit

public struct LayoutAuraNotification: Codable, Identifiable {
    public let id: String
    public let type: String?
    public let title: String?
    public let body: String?
    public let badge: String?
    public let url: String?
    public let read: Bool?
    public let pinned: Bool?
    public let archived: Bool?
    public let created_at: String?
}

public struct LayoutAuraFeedResponse: Codable {
    public let unread: Int
    public let has_more: Bool?
    public let next_cursor: String?
    public let items: [LayoutAuraNotification]
}

public final class LayoutAuraInboxClient {
    public let clientId: String
    public let userId: String
    public let platform: String
    public let userHash: String
    public let apiBase: String

    public init(
        clientId: String,
        userId: String = "",
        platform: String = "ios",
        userHash: String = "",
        apiBase: String = "https://layoutaura.com/api"
    ) {
        self.clientId = clientId
        self.userId = userId
        self.platform = platform
        self.userHash = userHash
        self.apiBase = apiBase.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    /// Hosted embed URL for WKWebView
    public func embedURL(theme: String = "light", accent: String = "") -> URL {
        let origin = apiBase.replacingOccurrences(of: "/api", with: "")
        var comps = URLComponents(string: "\(origin)/embed/inbox")!
        var q: [URLQueryItem] = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "platform", value: platform),
            URLQueryItem(name: "theme", value: theme),
        ]
        if !userId.isEmpty { q.append(URLQueryItem(name: "user_id", value: userId)) }
        if !userHash.isEmpty { q.append(URLQueryItem(name: "user_hash", value: userHash)) }
        if !accent.isEmpty { q.append(URLQueryItem(name: "accent", value: accent)) }
        comps.queryItems = q
        return comps.url!
    }

    /// Fetch paginated notifications via native async/await URLSession
    public func fetchFeed(tab: String = "all", cursor: String = "", limit: Int = 20) async throws -> LayoutAuraFeedResponse {
        var comps = URLComponents(string: "\(apiBase)/inbox/feed")!
        var q: [URLQueryItem] = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "platform", value: platform),
            URLQueryItem(name: "tab", value: tab),
            URLQueryItem(name: "limit", value: String(limit)),
        ]
        if !userId.isEmpty { q.append(URLQueryItem(name: "user_id", value: userId)) }
        if !userHash.isEmpty { q.append(URLQueryItem(name: "user_hash", value: userHash)) }
        if !cursor.isEmpty { q.append(URLQueryItem(name: "cursor", value: cursor)) }
        comps.queryItems = q
        let (data, _) = try await URLSession.shared.data(from: comps.url!)
        return try JSONDecoder().decode(LayoutAuraFeedResponse.self, from: data)
    }

    /// Persist action: read | unread | archive | unarchive | delete | snooze
    @discardableResult
    public func setState(id: String, action: String, hours: Int? = nil) async throws -> Bool {
        var req = URLRequest(url: URL(string: "\(apiBase)/inbox/state")!)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var body: [String: Any] = [
            "client_id": clientId,
            "user_id": userId,
            "id": id,
            "action": action,
        ]
        if !userHash.isEmpty { body["user_hash"] = userHash }
        if let h = hours { body["hours"] = h }
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (_, res) = try await URLSession.shared.data(for: req)
        return (res as? HTTPURLResponse)?.statusCode ?? 500 < 300
    }

    public func markRead(_ id: String = "all") async throws { try await setState(id: id, action: "read") }
    public func markUnread(_ id: String) async throws { try await setState(id: id, action: "unread") }
    public func archive(_ id: String = "all") async throws { try await setState(id: id, action: "archive") }
    public func snooze(_ id: String, hours: Int = 1) async throws { try await setState(id: id, action: "snooze", hours: hours) }
    public func delete(_ id: String) async throws { try await setState(id: id, action: "delete") }
}

/// Ready-to-use SwiftUI WKWebView wrapper
public struct LayoutAuraInboxView: UIViewRepresentable {
    public let client: LayoutAuraInboxClient
    public var theme: String = "light"
    public var accent: String = ""

    public init(client: LayoutAuraInboxClient, theme: String = "light", accent: String = "") {
        self.client = client
        self.theme = theme
        self.accent = accent
    }

    public func makeUIView(context: Context) -> WKWebView {
        let wv = WKWebView()
        wv.load(URLRequest(url: client.embedURL(theme: theme, accent: accent)))
        return wv
    }

    public func updateUIView(_ uiView: WKWebView, context: Context) {}
}
