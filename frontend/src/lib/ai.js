import { RiClaudeFill, RiOpenaiFill } from "react-icons/ri";
import { ai as nexAi } from "./nex.js";

export const AI_KEY = "nex-ai";

export const AI_PROVIDERS = {
  claude: {
    id: "claude",
    label: "Claude Code",
    command: "claude",
    Icon: RiClaudeFill,
  },
  codex: {
    id: "codex",
    label: "Codex",
    command: "codex",
    Icon: RiOpenaiFill,
  },
};

export const AI_MIN_WIDTH = 300;
export const AI_DEFAULT_WIDTH = 360;

export const DEFAULT_AI = { provider: "claude", cwd: "", edits: true, models: {}, width: AI_DEFAULT_WIDTH };

export function loadAiSettings() {
  try {
    const raw = localStorage.getItem(AI_KEY);
    if (!raw) return DEFAULT_AI;
    const parsed = { ...DEFAULT_AI, ...JSON.parse(raw) };
    delete parsed.model;
    if (!(parsed.width >= AI_MIN_WIDTH && parsed.width <= 1600)) parsed.width = AI_DEFAULT_WIDTH;
    if (!parsed.models || typeof parsed.models !== "object") parsed.models = {};
    return AI_PROVIDERS[parsed.provider] ? parsed : DEFAULT_AI;
  } catch {
    return DEFAULT_AI;
  }
}

export const ai = {
  detect: () => nexAi.detect(),
  models: (provider) => nexAi.models(provider),
  start: (params) => nexAi.start(params),
  send: (id, prompt, images) => nexAi.send(id, prompt, images),
  poll: (id, from) => nexAi.poll(id, from),
  stop: (id) => nexAi.stop(id),
  chatLoad: (provider, cwd) => nexAi.chatLoad(provider, cwd),
  chatSave: (provider, cwd, id, messages, sessionId) => nexAi.chatSave({ provider, cwd, id, messages, sessionId }),
  chatNew: (provider, cwd) => nexAi.chatNew(provider, cwd),
  chatList: (provider) => nexAi.chatList(provider),
  chatOpen: (provider, id) => nexAi.chatOpen(provider, id),
  chatRename: (id, name) => nexAi.chatRename(id, name),
  chatDelete: (id) => nexAi.chatDelete(id),
};
