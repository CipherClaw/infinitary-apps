import InfinitaryKit
import SwiftUI

/// What a box shows of its photos waiting to be sent: the one open in the viewer, and the one the keyboard rings.
struct PhonePhotoLook: Equatable {
    var open: PhonePhoto.ID?
    var ring: PhonePhoto.ID?
    /// The viewer is on screen, its closing included: a view under it can take neither the keys nor the focus until then.
    var covered = false
    /// The last photo was removed from the keyboard, so the field takes the focus once the viewer is gone.
    var toField = false
}

/// A box's photos waiting to be sent, in one row that scrolls sideways: the message box, a card's field and a task's steer
/// box draw the same one. A tap on a photo opens it (`waitingPhotoViewer`); only the cross on its corner removes it.
/// From a keyboard, Tab in the box's field rings the first photo (`tabReachesPhotos`), Tab and the arrows move the ring,
/// Return or Space opens the ringed photo, and Tab past the last one or Escape goes back to the field.
struct PhonePhotoChips: View {
    @Binding var photos: [PhonePhoto]
    @Binding var look: PhonePhotoLook
    let identifier: String
    /// The box's field holds the focus, so the ring never takes the keys from it.
    let typing: Bool
    let focusField: () -> Void
    @Environment(PhoneMessageContext.self) private var messageContext

    private static let side: CGFloat = 44
    private static let target: CGFloat = 28
    /// How far the cross's touch area stands out past the photo's corner, so the photo's middle stays the photo's own.
    private static let outset: CGFloat = 10
    /// The width two photos take, the room the row keeps beside the field on an iPhone on its side.
    static let pair = 2 * (side + outset)

    var body: some View {
        ScrollViewReader { scroller in
            ScrollView(.horizontal) {
                HStack(spacing: 0) { ForEach(photos) { photo in chip(photo).id(photo.id) } }
            }
            .onChange(of: look.ring) { _, ring in if let ring { scroller.scrollTo(ring) } }
        }
        .background {
            PhoneBrowsingKeys(active: look.ring != nil && look.open == nil && !look.covered && !typing, returnOpens: true,
                              keys: [.left, .right, .next, .open, .stop], yieldsToPresentations: true) { key in
                switch key {
                case .left: step(-1)
                case .right: step(1)
                case .next: if look.ring == photos.last?.id { leave() } else { step(1) }
                case .open: look.open = look.ring
                case .stop: leave()
                case .up, .down: break
                }
            }.frame(width: 0, height: 0).accessibilityHidden(true)
        }
        .onChange(of: typing) { _, typing in if typing { look.ring = nil } }
        .onChange(of: look.ring != nil) { _, ringed in messageContext.waitingPhotosTakeKeys = ringed }
        .onDisappear { if look.ring != nil { look.ring = nil; messageContext.waitingPhotosTakeKeys = false } }
    }

    private func chip(_ photo: PhonePhoto) -> some View {
        ZStack(alignment: .topTrailing) {
            Button { look.open = photo.id } label: {
                Image(uiImage: photo.image).resizable().scaledToFill()
                    .frame(width: Self.side, height: Self.side).clipped().contentShape(Rectangle())
            }
            .overlay {
                if look.ring == photo.id {
                    Rectangle().strokeBorder(PhoneTheme.accent, lineWidth: 2).allowsHitTesting(false)
                }
            }
            .accessibilityLabel(PhoneMessages.composerPictureOpen(name: PhonePhoto.name))
            .accessibilityIdentifier(identifier)
            .padding([.top, .trailing], Self.outset)
            Button {
                if look.ring == photo.id { look.ring = nil }
                photos.removeAll { $0.id == photo.id }
            } label: {
                Image(systemName: "xmark.circle.fill").foregroundStyle(PhoneTheme.text, PhoneTheme.surface)
                    .frame(width: Self.target, height: Self.target).contentShape(Rectangle())
            }
            .accessibilityLabel(PhoneMessages.phoneCommonRemovePhoto())
            .accessibilityIdentifier("\(identifier)-remove")
        }
    }

    private func step(_ offset: Int) {
        guard let at = photos.firstIndex(where: { $0.id == look.ring }) else { return }
        look.ring = photos[min(max(at + offset, 0), photos.count - 1)].id
    }

    private func leave() {
        look.ring = nil
        focusField()
    }
}

extension View {
    /// Tab in a box's field goes to its first waiting photo; with none waiting the field keeps the key.
    func tabReachesPhotos(_ photos: [PhonePhoto], _ look: Binding<PhonePhotoLook>, leaveField: @escaping () -> Void) -> some View {
        onKeyPress(keys: [.tab], phases: .down) { press in
            guard press.modifiers.isDisjoint(with: [.command, .option, .control, .shift]), let first = photos.first else { return .ignored }
            look.wrappedValue.ring = first.id
            leaveField()
            return .handled
        }
    }

    /// The viewer a box's waiting photo opens in. It hangs from the box, not its row of photos, which leaves with the last
    /// photo and is built again as the device turns.
    func waitingPhotoViewer(_ photos: Binding<[PhonePhoto]>, _ look: Binding<PhonePhotoLook>, session: ReadOnlySession,
                            focusField: @escaping () -> Void) -> some View {
        onChange(of: look.wrappedValue.open) { _, open in if open != nil { look.wrappedValue.covered = true } }
        .fullScreenCover(isPresented: Binding(
            get: { photos.wrappedValue.contains { $0.id == look.wrappedValue.open } },
            set: { shown in
                guard !shown else { return }
                // The ring goes back to the photo that opened the viewer, or to the one shown when that one was removed.
                if let ring = look.wrappedValue.ring, !photos.wrappedValue.contains(where: { $0.id == ring }) {
                    look.wrappedValue.ring = look.wrappedValue.open
                }
                look.wrappedValue.open = nil
            }), onDismiss: {
                look.wrappedValue.covered = false
                guard look.wrappedValue.toField else { return }
                look.wrappedValue.toField = false
                focusField()
            }) {
            PhoneWaitingPhotoViewer(photos: photos, look: look, session: session)
        }
    }
}

/// The box's waiting photos full screen, opened at the one tapped. Remove from message takes the shown one out of the box
/// and shows the next, or the one before at the end; removing the last closes the viewer.
private struct PhoneWaitingPhotoViewer: View {
    @Binding var photos: [PhonePhoto]
    @Binding var look: PhonePhotoLook
    let session: ReadOnlySession
    @State private var source = ShownSource()

    private var at: Int { photos.firstIndex { $0.id == look.open } ?? 0 }

    var body: some View {
        CardMediaView(presentation: presentation, session: session, title: PhoneMessages.composerPicturesNotSent(),
                      onIndex: { place in if photos.indices.contains(place) { look.open = photos[place].id } },
                      selected: at, remove: remove)
    }

    /// Only the shown photo carries its picture: a whole set is up to 25 MB, a third more once encoded.
    private var presentation: PhoneJSON {
        let pictures: [PhoneJSON] = photos.map { photo in
            .object([
                "key": .string(photo.id.uuidString),
                "src": .string(photo.id == look.open ? source.of(photo) : ""),
                "alt": .string(PhonePhoto.name),
            ])
        }
        return .object(["type": .string("pictures"), "pictures": .array(pictures)])
    }

    private func remove() {
        let place = at
        guard photos.indices.contains(place) else { return }
        let next = photos.indices.contains(place + 1) ? photos[place + 1] : place > 0 ? photos[place - 1] : nil
        let ringed = look.ring != nil
        look.open = next?.id
        photos.remove(at: place)
        if next == nil {
            look.ring = nil
            look.toField = ringed
        }
    }

    /// The shown photo's encoded picture, kept between draws so one photo is encoded once while it shows.
    @MainActor private final class ShownSource {
        private var id: PhonePhoto.ID?
        private var encoded = ""
        func of(_ photo: PhonePhoto) -> String {
            if id != photo.id {
                id = photo.id
                encoded = "data:image/jpeg;base64,\(photo.data.base64EncodedString())"
            }
            return encoded
        }
    }
}
