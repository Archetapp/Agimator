#if canImport(UIKit)
  import UIKit

  /// What a component's looks depend on besides its colors.
  struct BBALooksKey: Hashable {
    let props: [String: BBAPropValue]
    let state: String
  }

  /// What a component's layout depends on besides its fonts.
  struct BBALayoutKey: Hashable {
    let props: [String: BBAPropValue]
    let width: CGFloat
    let height: CGFloat
    let direction: BBALayoutDirection
  }

  // MARK: - Caches

  extension BBAComponentView {
    /// The looks for `state` with the props shown, worked out once until the props or colors change.
    func cachedLooks(_ state: String) throws -> [String: BBALook] {
      let key = BBALooksKey(props: props, state: state)
      if let cached = looksCache[key] { return cached }
      let looks = try component.looks(props: props, state: state, resolveColor: resolveColor, theme: document.theme)
      if looksCache.count >= 32 { looksCache.removeAll(keepingCapacity: true) }
      looksCache[key] = looks
      return looks
    }

    /// The fields `applyStatic` puts on labels and image views, by part.
    func staticFieldsOf(_ looks: [String: BBALook]) -> [String: BBALook] {
      var fields: [String: BBALook] = [:]
      for part in component.parts where part.kind == .text || part.kind == .image {
        fields[part.name] = looks[part.name]?.filter { Self.staticFieldNames.contains($0.key) }
      }
      return fields
    }

    static let staticFieldNames: Set<String> = [
      "text", "style", "textAlign", "maxLines", "minScale", "src", "fit",
    ]

    /// Every part's anchor, which `layoutSubviews` puts on its layer.
    static func anchors(_ looks: [String: BBALook]) -> [String: [Double]] {
      looks.mapValues { [$0["anchorX"]?.number ?? 0.5, $0["anchorY"]?.number ?? 0.5] }
    }
  }
#endif
