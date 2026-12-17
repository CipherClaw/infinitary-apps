import Foundation

/// Which side a reads-only phone updates (INF-1649): the older one, named in the line under the message box.
public enum PhoneUpdate: Equatable, Sendable {
    case phone, computer

    /// The computer is older when its contract's major is below the phone's; otherwise the phone updates.
    public static func side(phone: String, computer: String?) -> PhoneUpdate {
        func major(_ version: String?) -> Int? { version?.split(separator: ".").first.flatMap { Int($0) } }
        guard let mine = major(phone), let theirs = major(computer) else { return .phone }
        return theirs < mine ? .computer : .phone
    }

    /// `computer` is the name of the computer the phone shows, which the computer's side names.
    public func words(computer: String) -> String {
        switch self {
        case .phone: return PhoneMessages.phoneSessionUpdatePhone()
        case .computer: return PhoneMessages.phoneSessionUpdateComputer(computer: computer)
        }
    }

    /// The line under the message box while the computer still hears this phone's words (`messages-while-reading`).
    public func hearsWords(computer: String) -> String {
        switch self {
        case .phone: return PhoneMessages.phoneSessionHearsThisPhone()
        case .computer: return PhoneMessages.phoneSessionHearsComputer(computer: computer)
        }
    }
}
