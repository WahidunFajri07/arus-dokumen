import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';

export const clientIpHeader = 'x-arus-client-ip';
export const gatewayTokenHeader = 'x-arus-gateway-token';

export function normalizeIp(value: string | string[] | undefined): string | undefined {
  if (typeof value !== 'string') return;
  const address = value.trim().toLowerCase();
  if (!isIP(address)) return;
  const ipv4 = address.slice(7);
  return address.startsWith('::ffff:') && isIP(ipv4) === 4 ? ipv4 : address;
}

export function verifiedGatewayIp(req: IncomingMessage): string | undefined {
  const peer = normalizeIp(req.socket.remoteAddress);
  if (peer !== '127.0.0.1' && peer !== '::1') return;
  const token = process.env.ARUS_GATEWAY_TOKEN;
  const supplied = req.headers[gatewayTokenHeader];
  if (!token || typeof supplied !== 'string') return;
  const expectedBytes = Buffer.from(token);
  const suppliedBytes = Buffer.from(supplied);
  if (suppliedBytes.length !== expectedBytes.length || !timingSafeEqual(suppliedBytes, expectedBytes)) return;
  return normalizeIp(req.headers[clientIpHeader]);
}
