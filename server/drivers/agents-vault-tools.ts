// Vault tools for Workers, agents and Bestie. Results carry names, types, tags and fixed
// text only; values are typed on the server and never returned to the caller.
export const VAULT_TOOL_DEFINITIONS = [
  {
    name: "vault_list",
    description:
      "List Vault items you may use, by type or tag. Names, types and tags only; values stay hidden. If the Vault is locked, ask the person to unlock it on the Vault page.",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["login", "card", "contact", "api_key", "crypto"] },
        tag: { type: "string" },
      },
    },
  },
  {
    name: "vault_use",
    description:
      "Use one named Vault item: login signs in; card fills the card form in your own browser without submitting (first use asks the person); contact fills contact fields; type types one field into the focused browser or desktop field (card and crypto desktop uses ask every time; screen reads pause for 60s after). Values stay hidden; never type a crypto seed or private key into a web page.",
    inputSchema: {
      type: "object",
      properties: {
        item: { type: "string" },
        action: { type: "string", enum: ["login", "card", "contact", "type"] },
        field: { type: "string" },
      },
      required: ["item", "action"],
    },
  },
  {
    name: "vault_fill_card",
    description:
      "Fill a saved Card into the card form in your own browser. First use asks the person; later uses do not until the item is edited. Submits only when submit is true. Values stay hidden.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        submit: { type: "boolean" },
      },
    },
  },
  {
    name: "vault_fill_login",
    description:
      "Sign in with a named Vault Login on its own site. Values are typed by the server and never shown to you.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        submit: { type: "boolean" },
      },
    },
  },
] as const;

export const VAULT_TOOL_NAMES = ["vault_list", "vault_use", "vault_fill_card", "vault_fill_login"] as const;
