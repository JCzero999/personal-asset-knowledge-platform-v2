/**
 * ego lite 调用的系统代理检查与直连兜底（ADR-095）。
 *
 * 背景：本机系统代理指向 `127.0.0.1:36600`，代理客户端没开时 ego 的
 * Chromium 直接报 `ERR_PROXY_CONNECTION_FAILED`，整轮采集 / 发布落空。
 * ego lite 0.6.4.31 没有代理开关，CDP 也没有 `Network.setProxyOverride`，
 * 唯一能带 Chromium `--no-proxy-server` 的时机是启动浏览器——那会打断主人
 * 正在用的浏览器。所以这里只在**系统代理是本机回环地址且端口连不上**时，
 * 临时占用同一个回环端口做一个纯转发的直连中继，ego 跑完立即关闭。
 *
 * 边界：
 * - 不改系统代理设置，不改注册表，不动主人的启动项；
 * - 只监听回环地址，不对外暴露；不做 TLS 中间人，HTTPS 只转发 CONNECT 隧道；
 * - 代理正常 / 没配代理 / 走 PAC 时保持原路径；
 * - 连不上又没法直连兜底时返回 `unavailable`，由调用方记 skipped，不猜数。
 */
import { execFile } from "node:child_process";
import { connect, createServer, type Socket } from "node:net";

export type ProxyMode = "system" | "direct" | "none" | "unavailable" | "unknown";

export interface ProxyEndpoint {
  protocol: "http" | "socks";
  host: string;
  port: number;
}

export interface WindowsProxySettings {
  enabled: boolean;
  server: string;
  pacUrl: string | null;
}

export interface DirectRelay {
  mode: "direct";
  host: string;
  port: number;
  close(): Promise<void>;
  connections(): number;
}

export interface EgoProxyPlan {
  mode: ProxyMode;
  reason?: string;
  /** 实际启动的直连中继；没有则为空。 */
  relays: DirectRelay[];
  /** 幂等关闭所有中继。 */
  close(): Promise<void>;
}

export interface PrepareEgoProxyOptions {
  readSettings?: () => Promise<WindowsProxySettings>;
  probe?: (endpoint: ProxyEndpoint) => Promise<boolean>;
  createRelay?: (endpoint: ProxyEndpoint) => Promise<DirectRelay>;
}

const CRLF = "\r\n";
const CRLFCRLF = Buffer.from("\r\n\r\n", "latin1");
const MAX_HEADER_BYTES = 32 * 1024;
const RELAY_IDLE_MS = 120_000;
const RELAY_MAX_LIFE_MS = 6 * 60_000;
const UPSTREAM_CONNECT_MS = 15_000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isLoopbackHost(host: string): boolean {
  const value = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    value === "localhost" ||
    value === "::1" ||
    /^127(?:\.\d{1,3}){3}$/.test(value)
  );
}

function parseHostPort(value: string): Omit<ProxyEndpoint, "protocol"> | null {
  let text = value.trim();
  if (!text) return null;
  text = text.replace(/^(?:https?|socks[45]?):\/\//i, "");
  text = text.replace(/\/.*$/, "");
  if (!text) return null;

  let host: string;
  let portText: string;
  if (text.startsWith("[")) {
    const end = text.indexOf("]");
    if (end < 0) return null;
    host = text.slice(1, end);
    const rest = text.slice(end + 1);
    if (!rest.startsWith(":")) return null;
    portText = rest.slice(1);
  } else {
    const index = text.lastIndexOf(":");
    if (index <= 0) return null;
    host = text.slice(0, index);
    portText = text.slice(index + 1);
  }

  const port = Number(portText);
  if (!host.trim() || !Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { host: host.trim(), port };
}

/**
 * 解析 WinINET 的 `ProxyServer`。支持单地址、`http=...;https=...;socks=...`
 * 分段写法与带 scheme 的写法；不认识的项跳过，解析不到返回空数组。
 */
export function parseProxyServer(raw: string): ProxyEndpoint[] {
  const value = (raw || "").trim();
  if (!value) return [];

  const endpoints: ProxyEndpoint[] = [];
  const seen = new Set<string>();
  // 同一个 host:port 只留一项：中继同时认 HTTP 与 SOCKS5，不需要按协议重复。
  const push = (protocol: "http" | "socks", target: string): void => {
    const parsed = parseHostPort(target);
    if (!parsed) return;
    const key = `${parsed.host.toLowerCase()}|${parsed.port}`;
    if (seen.has(key)) return;
    seen.add(key);
    endpoints.push({ protocol, host: parsed.host, port: parsed.port });
  };

  if (value.includes("=")) {
    for (const part of value.split(";")) {
      const separator = part.indexOf("=");
      if (separator < 0) continue;
      const key = part.slice(0, separator).trim().toLowerCase();
      const target = part.slice(separator + 1).trim();
      if (!target) continue;
      if (key === "socks" || key === "socks4" || key === "socks5") {
        push("socks", target);
      } else if (key === "http" || key === "https") {
        push("http", target);
      }
    }
    return endpoints;
  }

  push("http", value);
  return endpoints;
}

/** 从 `reg query` 的文本里取一个值；键不存在时返回 null。 */
export function parseRegistryValue(stdout: string, name: string): string | null {
  const pattern = new RegExp(
    `^\\s*${name}\\s+REG_(?:DWORD|SZ|EXPAND_SZ|MULTI_SZ)\\s+(.+?)\\s*$`,
    "i",
  );
  for (const line of stdout.split(/\r?\n/)) {
    const match = line.match(pattern);
    if (match) return match[1].trim();
  }
  return null;
}

export function parseWindowsProxySettings(
  read: (name: string) => string | null,
): WindowsProxySettings {
  const enabled = read("ProxyEnable");
  const server = read("ProxyServer") ?? "";
  const pacUrl = read("AutoConfigURL");
  return {
    enabled: enabled === "1" || /^0x0*1$/i.test(enabled ?? ""),
    server,
    pacUrl: pacUrl && pacUrl.length > 0 ? pacUrl : null,
  };
}

async function queryRegistry(key: string, name: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "reg",
      ["query", key, "/v", name],
      { windowsHide: true, timeout: 5_000 },
      (error, stdout) => resolve(error ? null : stdout),
    );
  });
}

/** 只读当前用户的 WinINET 代理设置；非 Windows 返回未启用。 */
export async function readWindowsProxySettings(): Promise<WindowsProxySettings> {
  if (process.platform !== "win32") {
    return { enabled: false, server: "", pacUrl: null };
  }
  const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
  const [enable, server, pac] = await Promise.all([
    queryRegistry(key, "ProxyEnable"),
    queryRegistry(key, "ProxyServer"),
    queryRegistry(key, "AutoConfigURL"),
  ]);
  return parseWindowsProxySettings((name) => {
    if (name === "ProxyEnable") return enable === null ? null : parseRegistryValue(enable, name);
    if (name === "ProxyServer") return server === null ? null : parseRegistryValue(server, name);
    return pac === null ? null : parseRegistryValue(pac, name);
  });
}

type ConnectLike = (options: { host: string; port: number }) => Socket;

/** TCP 探活：短超时，连上就算可用；超时 / 拒绝 / 报错都算不可用。 */
export function probeTcp(
  host: string,
  port: number,
  timeoutMs = 500,
  connectImpl: ConnectLike = (options) => connect(options),
): Promise<boolean> {
  return new Promise((resolve) => {
    let socket: Socket;
    try {
      socket = connectImpl({ host, port });
    } catch {
      resolve(false);
      return;
    }

    let settled = false;
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);

    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
}

interface SocketReader {
  peek(count: number): Promise<Buffer | null>;
  read(count: number): Promise<Buffer | null>;
  readUntil(delimiter: Buffer, maxBytes: number): Promise<Buffer | null>;
  /** 暂停 socket、移除读取器，并交回已缓冲但还没消费的字节。 */
  detach(): Buffer;
}

function createReader(socket: Socket): SocketReader {
  let buffer = Buffer.alloc(0);
  let ended = false;
  let wake: (() => void) | null = null;

  const notify = (): void => {
    const resolve = wake;
    wake = null;
    resolve?.();
  };
  const onData = (chunk: Buffer): void => {
    buffer = Buffer.concat([buffer, chunk]);
    notify();
  };
  const onEnd = (): void => {
    ended = true;
    notify();
  };

  socket.on("data", onData);
  socket.on("end", onEnd);
  socket.on("error", onEnd);
  socket.on("close", onEnd);

  const wait = (): Promise<void> =>
    new Promise((resolve) => {
      wake = resolve;
    });

  return {
    async peek(count: number): Promise<Buffer | null> {
      while (buffer.length < count) {
        if (ended) return null;
        await wait();
      }
      return buffer.subarray(0, count);
    },
    async read(count: number): Promise<Buffer | null> {
      while (buffer.length < count) {
        if (ended) return null;
        await wait();
      }
      const out = buffer.subarray(0, count);
      buffer = buffer.subarray(count);
      return out;
    },
    async readUntil(delimiter: Buffer, maxBytes: number): Promise<Buffer | null> {
      for (;;) {
        const index = buffer.indexOf(delimiter);
        if (index >= 0) {
          const end = index + delimiter.length;
          const out = buffer.subarray(0, end);
          buffer = buffer.subarray(end);
          return out;
        }
        if (buffer.length > maxBytes || ended) return null;
        await wait();
      }
    },
    detach(): Buffer {
      socket.pause();
      socket.off("data", onData);
      socket.off("end", onEnd);
      socket.off("error", onEnd);
      socket.off("close", onEnd);
      const out = buffer;
      buffer = Buffer.alloc(0);
      return out;
    },
  };
}

function formatIpv6(buffer: Buffer): string {
  const groups: string[] = [];
  for (let index = 0; index < 16; index += 2) {
    groups.push(buffer.readUInt16BE(index).toString(16));
  }
  return groups.join(":");
}

function connectUpstream(host: string, port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    socket.setNoDelay(true);
    // 连接完成后仍可能出错；先挂空处理器，避免未处理的 error 事件。
    socket.on("error", () => {});
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`连接 ${host}:${port} 超时`));
    }, UPSTREAM_CONNECT_MS);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.pause();
      resolve(socket);
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

type SocketTracker = (socket: Socket) => void;

function trackSocket(sockets: Set<Socket>, socket: Socket): void {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
}

function sendHttpError(client: Socket, status: number, text: string): void {
  if (client.destroyed) return;
  client.end(`HTTP/1.1 ${status} ${text}${CRLF}Content-Length: 0${CRLF}Connection: close${CRLF}${CRLF}`);
}

function sendSocksFailure(client: Socket, code: number): void {
  if (client.destroyed) return;
  client.end(Buffer.from([0x05, code, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
}

async function handleHttp(client: Socket, reader: SocketReader, track: SocketTracker): Promise<void> {
  const head = await reader.readUntil(CRLFCRLF, MAX_HEADER_BYTES);
  if (!head) {
    client.destroy();
    return;
  }
  const lines = head.toString("latin1").split(CRLF);
  const requestLine = lines[0].match(/^([A-Z]+)\s+(\S+)\s+HTTP\/1\.[01]$/i);
  if (!requestLine) {
    sendHttpError(client, 400, "Bad Request");
    return;
  }
  const method = requestLine[1].toUpperCase();
  const target = requestLine[2];

  if (method === "CONNECT") {
    const endpoint = parseHostPort(target);
    if (!endpoint) {
      sendHttpError(client, 400, "Bad Request");
      return;
    }
    let upstream: Socket;
    try {
      upstream = await connectUpstream(endpoint.host, endpoint.port);
    } catch {
      sendHttpError(client, 502, "Bad Gateway");
      return;
    }
    track(upstream);
    const leftover = reader.detach();
    client.write(`HTTP/1.1 200 Connection Established${CRLF}Proxy-Agent: ego-direct-relay${CRLF}${CRLF}`);
    if (leftover.length > 0) upstream.write(leftover);
    upstream.pipe(client);
    client.pipe(upstream);
    return;
  }

  let url: URL;
  try {
    url = new URL(target);
  } catch {
    sendHttpError(client, 400, "Bad Request");
    return;
  }
  if (url.protocol !== "http:") {
    sendHttpError(client, 400, "Bad Request");
    return;
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const port = url.port ? Number(url.port) : 80;

  let upstream: Socket;
  try {
    upstream = await connectUpstream(host, port);
  } catch {
    sendHttpError(client, 502, "Bad Gateway");
    return;
  }
  track(upstream);

  const forwarded = lines
    .slice(1)
    .filter((line) => line.length > 0)
    .filter((line) => !/^(?:proxy-connection|proxy-authorization|connection):/i.test(line));
  const request = [
    `${method} ${url.pathname}${url.search} HTTP/1.1`,
    ...forwarded,
    "Connection: close",
    "",
    "",
  ].join(CRLF);
  upstream.write(request);
  const leftover = reader.detach();
  if (leftover.length > 0) upstream.write(leftover);
  upstream.pipe(client);
  client.pipe(upstream);
}

async function handleSocks(client: Socket, reader: SocketReader, track: SocketTracker): Promise<void> {
  const greeting = await reader.read(2);
  if (!greeting || greeting[0] !== 0x05) {
    client.destroy();
    return;
  }
  const methods = await reader.read(greeting[1]);
  if (!methods) {
    client.destroy();
    return;
  }
  if (!methods.includes(0x00)) {
    client.end(Buffer.from([0x05, 0xff]));
    return;
  }
  client.write(Buffer.from([0x05, 0x00]));

  const head = await reader.read(4);
  if (!head || head[0] !== 0x05) {
    client.destroy();
    return;
  }
  const command = head[1];
  const addressType = head[3];

  let host = "";
  if (addressType === 0x01) {
    const address = await reader.read(4);
    if (!address) return void client.destroy();
    host = Array.from(address).join(".");
  } else if (addressType === 0x03) {
    const length = await reader.read(1);
    if (!length) return void client.destroy();
    const address = await reader.read(length[0]);
    if (!address) return void client.destroy();
    host = address.toString("utf8");
  } else if (addressType === 0x04) {
    const address = await reader.read(16);
    if (!address) return void client.destroy();
    host = formatIpv6(address);
  } else {
    sendSocksFailure(client, 0x08);
    return;
  }

  const portBytes = await reader.read(2);
  if (!portBytes) {
    client.destroy();
    return;
  }
  const port = portBytes.readUInt16BE(0);
  if (command !== 0x01) {
    sendSocksFailure(client, 0x07);
    return;
  }

  let upstream: Socket;
  try {
    upstream = await connectUpstream(host, port);
  } catch {
    sendSocksFailure(client, 0x05);
    return;
  }
  track(upstream);
  const leftover = reader.detach();
  client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
  if (leftover.length > 0) upstream.write(leftover);
  upstream.pipe(client);
  client.pipe(upstream);
}

function bindHost(host: string): string {
  return host.trim().toLowerCase() === "localhost" ? "127.0.0.1" : host.trim();
}

/**
 * 在回环地址上启动一个纯转发中继，模拟原来的本机代理端口。
 * 只支持 HTTP CONNECT、绝对 URI 的普通 HTTP 与 SOCKS5 CONNECT。
 */
export async function createDirectRelay(
  host: string,
  port: number,
  options: { idleTimeoutMs?: number; maxLifeMs?: number } = {},
): Promise<DirectRelay> {
  const idleTimeoutMs = options.idleTimeoutMs ?? RELAY_IDLE_MS;
  const maxLifeMs = options.maxLifeMs ?? RELAY_MAX_LIFE_MS;
  const sockets = new Set<Socket>();
  let closed = false;

  const server = createServer((client) => {
    if (closed) {
      client.destroy();
      return;
    }
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => {});
    client.setTimeout(idleTimeoutMs, () => client.destroy());
    const reader = createReader(client);
    const track: SocketTracker = (socket) => trackSocket(sockets, socket);
    void (async () => {
      const first = await reader.peek(1);
      if (!first) {
        client.destroy();
        return;
      }
      if (first[0] === 0x05) {
        await handleSocks(client, reader, track);
      } else {
        await handleHttp(client, reader, track);
      }
    })().catch(() => client.destroy());
  });

  const listenError = await new Promise<Error | null>((resolve) => {
    const onError = (error: Error): void => resolve(error);
    server.once("error", onError);
    server.listen({ host: bindHost(host), port, exclusive: true }, () => {
      server.off("error", onError);
      resolve(null);
    });
  });
  if (listenError) throw listenError;
  server.on("error", () => {});

  const address = server.address();
  const boundPort = address && typeof address === "object" ? address.port : port;

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    clearTimeout(lifeTimer);
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  const lifeTimer = setTimeout(() => {
    void close();
  }, maxLifeMs);
  lifeTimer.unref?.();

  return {
    mode: "direct",
    host: bindHost(host),
    port: boundPort,
    close,
    connections: () => sockets.size,
  };
}

function defaultProbe(endpoint: ProxyEndpoint): Promise<boolean> {
  return probeTcp(endpoint.host, endpoint.port, isLoopbackHost(endpoint.host) ? 400 : 1_200);
}

/**
 * 决定这次 ego 调用怎么走网络：
 * - `system`：系统代理可用，原样交给 Chromium；
 * - `none`：没配代理；
 * - `direct`：系统代理是本机回环但没监听，已临时起同端口直连中继；
 * - `unavailable`：代理不可用且兜底不了，调用方应记 skipped；
 * - `unknown`：PAC / 读不到设置 / 非 Windows，保持原路径。
 */
export async function prepareEgoProxy(
  options: PrepareEgoProxyOptions = {},
): Promise<EgoProxyPlan> {
  const readSettings = options.readSettings ?? readWindowsProxySettings;
  const probe = options.probe ?? defaultProbe;
  const startRelay = options.createRelay ?? ((endpoint: ProxyEndpoint) => createDirectRelay(endpoint.host, endpoint.port));
  const relays: DirectRelay[] = [];

  const close = async (): Promise<void> => {
    for (const relay of relays) {
      await relay.close().catch(() => {});
    }
  };

  try {
    const settings = await readSettings();
    if (settings.pacUrl) {
      return { mode: "unknown", reason: "系统代理走 PAC 自动配置，桥接不接管", relays, close };
    }
    if (!settings.enabled) {
      return { mode: "none", relays, close };
    }
    const endpoints = parseProxyServer(settings.server);
    if (endpoints.length === 0) {
      return {
        mode: "unknown",
        reason: `系统代理地址看不懂：${settings.server || "(空)"}`,
        relays,
        close,
      };
    }

    for (const endpoint of endpoints) {
      if (await probe(endpoint)) continue;
      if (!isLoopbackHost(endpoint.host)) {
        await close();
        return {
          mode: "unavailable",
          reason: `系统代理 ${endpoint.host}:${endpoint.port} 连不上，不是本机地址，无法直连兜底`,
          relays,
          close,
        };
      }
      try {
        relays.push(await startRelay(endpoint));
      } catch (error) {
        await close();
        return {
          mode: "unavailable",
          reason:
            `系统代理 ${endpoint.host}:${endpoint.port} 连不上，直连中继也没能启动：` +
            errorMessage(error),
          relays,
          close,
        };
      }
    }

    if (relays.length > 0) {
      return {
        mode: "direct",
        reason: `系统代理不可用，已临时直连：${endpoints.map((item) => `${item.host}:${item.port}`).join(" / ")}`,
        relays,
        close,
      };
    }
    return { mode: "system", relays, close };
  } catch (error) {
    await close();
    return {
      mode: "unknown",
      reason: `检查系统代理失败：${errorMessage(error)}`,
      relays,
      close,
    };
  }
}
