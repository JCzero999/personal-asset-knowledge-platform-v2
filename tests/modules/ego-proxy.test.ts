import { createServer as createHttpServer } from "node:http";
import { connect, createServer, type Server, type Socket } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createDirectRelay,
  isLoopbackHost,
  parseProxyServer,
  parseRegistryValue,
  parseWindowsProxySettings,
  prepareEgoProxy,
  probeTcp,
  type DirectRelay,
} from "../../src/modules/media/logic/ego-proxy";

/**
 * ego 调用的系统代理检查与直连兜底（ADR-095）。
 *
 * 这些用例不启动真浏览器，也不读 / 改本机系统代理：
 * - 探活用本机临时 TCP 服务与永不连接的假 socket；
 * - 中继用本机 echo / HTTP 服务模拟浏览器与目标站；
 * - 决策用注入的设置与探活结果。
 */

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    await cleanup?.();
  }
});

function track(cleanup: () => Promise<void> | void): void {
  cleanups.push(cleanup);
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address !== "object") {
        reject(new Error("没有拿到监听端口"));
        return;
      }
      resolve(address.port);
    });
  });
}

async function startEchoServer(): Promise<number> {
  const server = createServer((socket) => {
    socket.on("data", (chunk) => socket.write(chunk));
    socket.on("error", () => {});
  });
  const port = await listen(server);
  track(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return port;
}

async function startHttpServer(): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createHttpServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`relay-ok:${req.url}`);
    });
  });
  const port = await listen(server);
  const close = (): Promise<void> =>
    new Promise((resolve) => {
      server.close(() => resolve());
    });
  track(close);
  return { port, close };
}

function openSocket(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port });
    socket.once("connect", () => resolve(socket));
    socket.once("error", reject);
    track(() => {
      socket.destroy();
    });
  });
}

function readUntil(socket: Socket, marker: string, timeoutMs = 2_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    const timer = setTimeout(() => {
      socket.off("data", onData);
      reject(new Error(`等待 ${JSON.stringify(marker)} 超时，已收到 ${data.slice(0, 120)}`));
    }, timeoutMs);
    const onData = (chunk: Buffer): void => {
      data += chunk.toString("latin1");
      if (data.includes(marker)) {
        clearTimeout(timer);
        socket.off("data", onData);
        resolve(data);
      }
    };
    socket.on("data", onData);
  });
}

function readBytes(socket: Socket, count: number, timeoutMs = 2_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => {
      socket.off("data", onData);
      reject(new Error(`等待 ${count} 字节超时，已收到 ${buffer.length}`));
    }, timeoutMs);
    const onData = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length >= count) {
        clearTimeout(timer);
        socket.off("data", onData);
        resolve(buffer);
      }
    };
    socket.on("data", onData);
  });
}

describe("系统代理地址解析", () => {
  it("单地址、带 scheme、IPv6 与分段写法", () => {
    expect(parseProxyServer("127.0.0.1:36600")).toEqual([
      { protocol: "http", host: "127.0.0.1", port: 36600 },
    ]);
    expect(parseProxyServer("http://127.0.0.1:7890/")).toEqual([
      { protocol: "http", host: "127.0.0.1", port: 7890 },
    ]);
    expect(parseProxyServer("[::1]:8080")).toEqual([
      { protocol: "http", host: "::1", port: 8080 },
    ]);
    expect(parseProxyServer("http=127.0.0.1:7890;https=127.0.0.1:7891;socks=127.0.0.1:7890")).toEqual([
      { protocol: "http", host: "127.0.0.1", port: 7890 },
      { protocol: "http", host: "127.0.0.1", port: 7891 },
    ]);
    expect(parseProxyServer("socks=127.0.0.1:1080")).toEqual([
      { protocol: "socks", host: "127.0.0.1", port: 1080 },
    ]);
  });

  it("空值、缺端口、非法端口都返回空数组，不猜", () => {
    expect(parseProxyServer("")).toEqual([]);
    expect(parseProxyServer("   ")).toEqual([]);
    expect(parseProxyServer("127.0.0.1")).toEqual([]);
    expect(parseProxyServer("127.0.0.1:0")).toEqual([]);
    expect(parseProxyServer("127.0.0.1:99999")).toEqual([]);
    expect(parseProxyServer("ftp=127.0.0.1:21")).toEqual([]);
  });

  it("只把回环地址当作可以本机兜底", () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("127.5.6.7")).toBe(true);
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("::1")).toBe(true);
    expect(isLoopbackHost("[::1]")).toBe(true);
    expect(isLoopbackHost("192.168.1.2")).toBe(false);
    expect(isLoopbackHost("proxy.example.com")).toBe(false);
  });
});

describe("WinINET 代理设置解析", () => {
  const output = [
    "",
    "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
    "    ProxyEnable    REG_DWORD    0x1",
    "    ProxyServer    REG_SZ    127.0.0.1:36600",
    "",
  ].join("\r\n");

  it("从 reg query 文本里取值", () => {
    expect(parseRegistryValue(output, "ProxyEnable")).toBe("0x1");
    expect(parseRegistryValue(output, "ProxyServer")).toBe("127.0.0.1:36600");
    expect(parseRegistryValue(output, "AutoConfigURL")).toBeNull();
  });

  it("组装成启用 / 禁用与 PAC", () => {
    const values: Record<string, string | null> = {
      ProxyEnable: "0x1",
      ProxyServer: "127.0.0.1:36600",
      AutoConfigURL: null,
    };
    expect(parseWindowsProxySettings((name) => values[name] ?? null)).toEqual({
      enabled: true,
      server: "127.0.0.1:36600",
      pacUrl: null,
    });
    values.ProxyEnable = "0x0";
    expect(parseWindowsProxySettings((name) => values[name] ?? null).enabled).toBe(false);
    values.ProxyEnable = "0x1";
    values.AutoConfigURL = "http://127.0.0.1:7890/proxy.pac";
    expect(parseWindowsProxySettings((name) => values[name] ?? null).pacUrl).toBe(
      "http://127.0.0.1:7890/proxy.pac",
    );
  });
});

describe("代理探活", () => {
  it("端口在监听时算可用", async () => {
    const port = await startEchoServer();
    await expect(probeTcp("127.0.0.1", port, 300)).resolves.toBe(true);
  });

  it("端口没监听时算不可用", async () => {
    const server = createServer();
    const port = await listen(server);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await expect(probeTcp("127.0.0.1", port, 300)).resolves.toBe(false);
  });

  it("一直连不上时按超时返回不可用", async () => {
    // 不用真 Socket：任何事件都不触发，只剩探活自己的超时计时器。
    const silentSocket = {
      once: () => silentSocket,
      destroy: () => {},
    } as unknown as Socket;
    const neverConnect = (): Socket => silentSocket;
    const started = Date.now();
    await expect(probeTcp("127.0.0.1", 36600, 100, neverConnect)).resolves.toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(70);
  });
});

describe("直连中继", () => {
  it("转发 HTTP CONNECT 隧道", async () => {
    const targetPort = await startEchoServer();
    const relay = await createDirectRelay("127.0.0.1", 0);
    track(() => relay.close());
    const client = await openSocket(relay.port);

    client.write(`CONNECT 127.0.0.1:${targetPort} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`);
    const response = await readUntil(client, "\r\n\r\n");
    expect(response).toContain("HTTP/1.1 200");

    client.write("ping-connect");
    const echoed = await readUntil(client, "ping-connect");
    expect(echoed).toContain("ping-connect");
  });

  it("转发 SOCKS5 CONNECT", async () => {
    const targetPort = await startEchoServer();
    const relay = await createDirectRelay("127.0.0.1", 0);
    track(() => relay.close());
    const client = await openSocket(relay.port);

    client.write(Buffer.from([0x05, 0x01, 0x00]));
    expect((await readBytes(client, 2)).equals(Buffer.from([0x05, 0x00]))).toBe(true);

    client.write(
      Buffer.from([
        0x05,
        0x01,
        0x00,
        0x01,
        127,
        0,
        0,
        1,
        (targetPort >> 8) & 0xff,
        targetPort & 0xff,
      ]),
    );
    const reply = await readBytes(client, 10);
    expect(reply[0]).toBe(0x05);
    expect(reply[1]).toBe(0x00);

    client.write("ping-socks");
    const echoed = await readUntil(client, "ping-socks");
    expect(echoed).toContain("ping-socks");
  });

  it("转发绝对 URI 的普通 HTTP 请求", async () => {
    const http = await startHttpServer();
    const relay = await createDirectRelay("127.0.0.1", 0);
    track(() => relay.close());
    const client = await openSocket(relay.port);

    client.write(
      `GET http://127.0.0.1:${http.port}/abs?x=1 HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${http.port}\r\nProxy-Connection: keep-alive\r\n\r\n`,
    );
    const response = await readUntil(client, "relay-ok:/abs?x=1");
    expect(response).toContain("200");
    expect(response).toContain("relay-ok:/abs?x=1");
  });

  it("关闭后不再接受连接", async () => {
    const relay = await createDirectRelay("127.0.0.1", 0);
    await relay.close();
    await expect(openSocket(relay.port)).rejects.toBeTruthy();
  });
});

describe("ego 代理决策", () => {
  function fakeRelay(port = 36600): DirectRelay {
    return {
      mode: "direct",
      host: "127.0.0.1",
      port,
      close: vi.fn(async () => {}),
      connections: () => 0,
    };
  }

  it("没配代理走原路径", async () => {
    const plan = await prepareEgoProxy({
      readSettings: async () => ({ enabled: false, server: "", pacUrl: null }),
    });
    expect(plan.mode).toBe("none");
    expect(plan.relays).toEqual([]);
    await plan.close();
  });

  it("PAC 不接管，保持原路径", async () => {
    const plan = await prepareEgoProxy({
      readSettings: async () => ({
        enabled: true,
        server: "127.0.0.1:36600",
        pacUrl: "http://127.0.0.1:7890/proxy.pac",
      }),
    });
    expect(plan.mode).toBe("unknown");
    expect(plan.reason).toContain("PAC");
    await plan.close();
  });

  it("代理可用时走 system", async () => {
    const plan = await prepareEgoProxy({
      readSettings: async () => ({ enabled: true, server: "127.0.0.1:36600", pacUrl: null }),
      probe: async () => true,
    });
    expect(plan.mode).toBe("system");
    expect(plan.relays).toEqual([]);
    await plan.close();
  });

  it("本机代理不可用时起直连中继并记录 direct", async () => {
    const relay = fakeRelay();
    const plan = await prepareEgoProxy({
      readSettings: async () => ({ enabled: true, server: "127.0.0.1:36600", pacUrl: null }),
      probe: async () => false,
      createRelay: async () => relay,
    });
    expect(plan.mode).toBe("direct");
    expect(plan.relays).toHaveLength(1);
    await plan.close();
    expect(relay.close).toHaveBeenCalledTimes(1);
  });

  it("远程代理不可用时不假装成功", async () => {
    const plan = await prepareEgoProxy({
      readSettings: async () => ({
        enabled: true,
        server: "192.168.1.10:7890",
        pacUrl: null,
      }),
      probe: async () => false,
    });
    expect(plan.mode).toBe("unavailable");
    expect(plan.reason).toContain("不是本机地址");
    await plan.close();
  });

  it("中继起不来时返回 unavailable，不跑空一轮", async () => {
    const plan = await prepareEgoProxy({
      readSettings: async () => ({ enabled: true, server: "127.0.0.1:36600", pacUrl: null }),
      probe: async () => false,
      createRelay: async () => {
        throw new Error("EADDRINUSE");
      },
    });
    expect(plan.mode).toBe("unavailable");
    expect(plan.reason).toContain("EADDRINUSE");
    await plan.close();
  });

  it("设置读不懂时保持原路径，不擅自兜底", async () => {
    const plan = await prepareEgoProxy({
      readSettings: async () => ({ enabled: true, server: "不是地址", pacUrl: null }),
    });
    expect(plan.mode).toBe("unknown");
    await plan.close();
  });
});
