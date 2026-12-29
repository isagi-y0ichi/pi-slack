// Apart from `net.ts`: the page checks settings with it, and takes no Node module.
export const isLoopbackHost = (host: string) => ["localhost", "127.0.0.1", "[::1]", "::1"].includes(host);
