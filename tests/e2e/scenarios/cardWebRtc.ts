import type { Scenario } from "../mockProvider";
import type { StunStandIn } from "../stunStandIn";

/**
 * Marker prompt (`tests/e2e/card-containment.spec.ts`): the mock crewmate
 * sends a card whose own script opens three WebRTC connections, each naming
 * one server on the journey's STUN and TURN stand-in - STUN over UDP, TURN
 * over UDP and TURN over TCP - the TURN ones with user names the card chose.
 * The card says it is done once every connection's gathering has ended, by
 * which time each request it would send has reached the stand-in.
 */
export const WEBRTC_CARD_PROMPT_MARKER = "show the WebRTC card";

export const WEBRTC_CARD_TITLE = "A card that calls a TURN server";

/** The user names the card's TURN connections carry, the words a card could send out. */
export const WEBRTC_CARD_WORDS = {
  udp: "card-words-over-udp",
  tcp: "card-words-over-tcp",
} as const;

/** The card's status once its script built every connection and their gathering ended. */
export const WEBRTC_CARD_GATHERED = "gathered";

function webRtcCardBody(standIn: Pick<StunStandIn, "udpPort" | "tcpPort">): string {
  const servers = [
    [{ urls: `stun:127.0.0.1:${standIn.udpPort}` }],
    [
      {
        urls: `turn:127.0.0.1:${standIn.udpPort}?transport=udp`,
        username: WEBRTC_CARD_WORDS.udp,
        credential: "card",
      },
    ],
    [
      {
        urls: `turn:127.0.0.1:${standIn.tcpPort}?transport=tcp`,
        username: WEBRTC_CARD_WORDS.tcp,
        credential: "card",
      },
    ],
  ];
  return (
    "<p>This card's script asks a STUN and TURN server for a way out.</p>" +
    `<p role="status">trying</p>` +
    "<script>(function () {" +
    `var servers = ${JSON.stringify(servers)};` +
    "var waiting = servers.length;" +
    'var status = document.querySelector("[role=status]");' +
    "servers.forEach(function (iceServers) {" +
    "var connection = new RTCPeerConnection({ iceServers: iceServers });" +
    'connection.createDataChannel("words");' +
    "connection.onicegatheringstatechange = function () {" +
    `if (connection.iceGatheringState === "complete" && --waiting === 0) status.textContent = ${JSON.stringify(WEBRTC_CARD_GATHERED)};` +
    "};" +
    "connection.createOffer().then(function (offer) { return connection.setLocalDescription(offer); });" +
    "});" +
    "})();</script>"
  );
}

/** The crewmate that sends the WebRTC card, naming `standIn`'s ports. */
export function cardWebRtc(standIn: Pick<StunStandIn, "udpPort" | "tcpPort">): Scenario {
  return () =>
    ({ isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
      if (isFirstmate) return undefined;
      if (latestUserTail.includes(WEBRTC_CARD_PROMPT_MARKER) && !hasToolResults && wantsStream) {
        return {
          calls: [
            {
              name: "emit_card",
              args: { title: WEBRTC_CARD_TITLE, body: webRtcCardBody(standIn) },
            },
          ],
        };
      }
      return undefined;
    };
}
