// Connects to the FAA's SWIM Cloud Distribution Service (SCDS) and feeds each
// message to the StreamFilter. SCDS is free; you get a queue, a URL, a VPN name
// and credentials when your subscription is approved in the FAA's SWIFT portal.
//
// SCDS speaks Solace messaging. Solace publishes a Node client (npm "solclientjs")
// under its own license, so it isn't bundled here: install it on the server next to
// the app (`npm install solclientjs`) and this module loads it at start-up.
import type { Config } from "./config.ts";
import type { StreamFilter } from "./stream.ts";

export interface SwimStatus {
  connected: boolean;
  lastMessageAt: string | null;
  error: string | null;
}

export async function startSwim(cfg: NonNullable<Config["swim"]>, filter: StreamFilter, status: SwimStatus) {
  let solace: any;
  try {
    // @ts-ignore optional dependency, installed on the server only
    solace = (await import("solclientjs")).default;
  } catch {
    status.error = "solclientjs isn't installed on the server";
    console.error(`[swim] ${status.error}`);
    return;
  }
  const factory = new solace.SolclientFactoryProperties();
  factory.profile = solace.SolclientFactoryProfiles.version10;
  solace.SolclientFactory.init(factory);

  const connect = () => {
    const session = solace.SolclientFactory.createSession({
      url: cfg.url,
      vpnName: cfg.vpn,
      userName: cfg.user,
      password: cfg.password,
      reconnectRetries: -1,
      // The FAA requires compression to stay on.
      compressionLevel: 1,
    });
    session.on(solace.SessionEventCode.UP_NOTICE, () => {
      status.connected = true;
      status.error = null;
      const consumer = session.createMessageConsumer({
        queueDescriptor: { name: cfg.queue, type: solace.QueueType.QUEUE },
        acknowledgeMode: solace.MessageConsumerAcknowledgeMode.AUTO,
      });
      consumer.on(solace.MessageConsumerEventName.MESSAGE, (m: any) => {
        status.lastMessageAt = new Date().toISOString();
        const body = m.getBinaryAttachment?.() ?? m.getSdtContainer?.()?.getValue?.();
        const xml = typeof body === "string" ? body : body ? Buffer.from(body, "latin1").toString("utf8") : "";
        try {
          filter.handle(xml);
        } catch (e) {
          console.error("[swim] could not read a message", e);
        }
      });
      consumer.on(solace.MessageConsumerEventName.DOWN_ERROR, (e: any) => (status.error = String(e?.message ?? e)));
      consumer.connect();
    });
    session.on(solace.SessionEventCode.DISCONNECTED, () => {
      status.connected = false;
      setTimeout(connect, 10_000);
    });
    session.on(solace.SessionEventCode.CONNECT_FAILED_ERROR, (e: any) => {
      status.connected = false;
      status.error = String(e?.message ?? "connect failed");
    });
    session.connect();
  };
  connect();
}
