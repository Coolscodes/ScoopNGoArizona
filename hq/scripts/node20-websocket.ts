// supabase-js refuses to start on Node 20 without a WebSocket, though only its
// realtime feature (unused here) needs one. Import this before lib/supabase.
const g = globalThis as { WebSocket?: unknown };
g.WebSocket ??= class {
  constructor() {
    throw new Error('WebSocket is not available in scripts');
  }
};

export {};
