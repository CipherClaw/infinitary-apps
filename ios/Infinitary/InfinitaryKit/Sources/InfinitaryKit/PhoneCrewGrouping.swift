import Foundation

/// INF-14053's plan: Group crew animation on this device, under Settings → Appearance beside its Theme, saved here and
/// never sent to the computer (docs/ios.md, "Grouping the crew"). Nothing saved means this device has not chosen yet,
/// so it starts from the computer's own choice, once.
public enum PhoneCrewGrouping {
    static let key = "phone-crew-grouping"
    /// Each choice in the order Settings lists them, as the computer names them.
    public static let choices = ["computer", "project", "none"]

    /// This device's choice, or nil while it has none; a value this version does not know is none.
    public static func saved(in defaults: UserDefaults = .standard) -> String? {
        defaults.string(forKey: key).flatMap { choices.contains($0) ? $0 : nil }
    }

    public static func save(_ grouping: String, in defaults: UserDefaults = .standard) {
        guard choices.contains(grouping) else { return }
        defaults.set(grouping, forKey: key)
    }

    /// What the crew scene draws: this device's choice, else the computer's as heard, else by computer. A computer
    /// without `crew-grouping` offers no choice, so its crew sit by computer.
    public static func drawn(saved: String?, heard: String?, homeGroupsCrew: Bool) -> String {
        guard homeGroupsCrew else { return "computer" }
        return saved ?? heard ?? "computer"
    }
}
