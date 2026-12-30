export type GatewayMode = "LIVE_VSRO" | "SIMULATION" | "DISCONNECTED";

export interface SroCharacterSummary {
  refObjID: number;
  name: string;
  level: number;
  hp: number;
  mp: number;
  isDeleting?: boolean;
}

export interface GatewayEvents {
  onWelcome?: (mode: GatewayMode, gatewayOnline: boolean) => void;
  onGatewayHandoff?: (agentHost: string, agentPort: number) => void;
  onCharList?: (characters: SroCharacterSummary[]) => void;
  onWorldEnter?: (character: { name: string; level: number; hp?: number; mp?: number; uniqueId?: number }) => void;
  onLoginOk?: (mode: GatewayMode, characterName: string) => void;
  onLoginError?: (message: string, errorCode: number) => void;
  onAgentError?: (message: string, errorCode: number) => void;
  onMoveAck?: (x: number, y: number, z: number) => void;
}

/**
 * Browser-side WebSocket client connecting to Silkroad Web Gateway (ws://127.0.0.1:8090/ws).
 */
export class GatewayClient {
  private ws: WebSocket | null = null;
  private mode: GatewayMode = "DISCONNECTED";
  private lastMoveSent = 0;

  constructor(private readonly url: string, private readonly events: GatewayEvents = {}) {}

  public getMode(): GatewayMode {
    return this.mode;
  }

  public connect(): void {
    try {
      this.ws = new WebSocket(this.url);
      this.ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === "welcome") {
            this.mode = msg.mode === "LIVE_VSRO" ? "LIVE_VSRO" : "SIMULATION";
            this.events.onWelcome?.(this.mode, Boolean(msg.gatewayOnline));
          } else if (msg.type === "gateway_handoff") {
            this.mode = "LIVE_VSRO";
            this.events.onGatewayHandoff?.(String(msg.agentHost || "127.0.0.1"), Number(msg.agentPort || 15884));
          } else if (msg.type === "char_list") {
            this.mode = "LIVE_VSRO";
            this.events.onCharList?.(Array.isArray(msg.characters) ? msg.characters : []);
          } else if (msg.type === "world_enter") {
            this.mode = "LIVE_VSRO";
            this.events.onWorldEnter?.(msg.character || { name: "Unknown", level: 1 });
          } else if (msg.type === "login_ok") {
            this.mode = msg.mode === "LIVE_VSRO" ? "LIVE_VSRO" : "SIMULATION";
            this.events.onLoginOk?.(this.mode, msg.character?.name || msg.username || "Glaive_Master");
          } else if (msg.type === "login_error") {
            this.events.onLoginError?.(String(msg.message || "Login failed"), Number(msg.errorCode || 0));
          } else if (msg.type === "agent_error") {
            this.events.onAgentError?.(String(msg.message || "AgentServer error"), Number(msg.errorCode || 0));
          } else if (msg.type === "move_ack") {
            this.events.onMoveAck?.(Number(msg.x), Number(msg.y), Number(msg.z));
          }
        } catch {
          // ignore malformed frame
        }
      };
      this.ws.onerror = () => {
        this.mode = "SIMULATION";
      };
      this.ws.onclose = () => {
        this.mode = "DISCONNECTED";
      };
    } catch {
      this.mode = "SIMULATION";
    }
  }

  public sendLogin(username: string, password: string, server: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "login", username, password, server }));
    } else {
      this.events.onLoginOk?.("SIMULATION", username);
    }
  }

  public selectCharacter(name: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && name) {
      this.ws.send(JSON.stringify({ type: "select_character", name }));
    }
  }

  public sendMoveSync(x: number, y: number, z: number): void {
    const now = performance.now();
    if (now - this.lastMoveSent < 150) return;
    this.lastMoveSent = now;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "move_sync", x: Number(x.toFixed(2)), y: Number(y.toFixed(2)), z: Number(z.toFixed(2)) }));
    }
  }
}
