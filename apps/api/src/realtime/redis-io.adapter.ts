import { type INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { WS_PING_INTERVAL_MS, WS_PING_TIMEOUT_MS } from '@operix/config';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { ApiEnvService } from '../core/config/core-config.module.js';

export class RedisIoAdapter extends IoAdapter {
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private readonly corsOrigins: string[];
  private readonly redisUrl: string;

  constructor(appOrHttpServer: INestApplicationContext) {
    super(appOrHttpServer);
    const envService = appOrHttpServer.get(ApiEnvService);
    this.corsOrigins = envService.env.CORS_ORIGINS;
    this.redisUrl = envService.env.REDIS_URL;
  }

  async connectToRedis(): Promise<boolean> {
    if (this.adapterConstructor) {
      return true;
    }
    try {
      const pubClient = new Redis(this.redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: null,
        enableOfflineQueue: false,
        retryStrategy: (times) => (times <= 1 ? 100 : null),
      });
      const subClient = pubClient.duplicate({ lazyConnect: true });
      pubClient.on('error', () => {
        // Handled cleanly via fallback to in-memory Socket.IO adapter
      });
      subClient.on('error', () => {
        // Handled cleanly via fallback
      });

      await Promise.all([pubClient.connect(), subClient.connect()]);
      this.pubClient = pubClient;
      this.subClient = subClient;
      this.adapterConstructor = createAdapter(pubClient, subClient);
      return true;
    } catch {
      return false;
    }
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const mergedOptions = {
      ...(options ?? {}),
      pingInterval: WS_PING_INTERVAL_MS,
      pingTimeout: WS_PING_TIMEOUT_MS,
      cors: {
        origin: this.corsOrigins,
        credentials: true,
      },
    } as ServerOptions;

    const server = super.createIOServer(port, mergedOptions) as Server;

    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }

    return server;
  }

  async closeRedis(): Promise<void> {
    if (this.pubClient) {
      const client = this.pubClient;
      this.pubClient = null;
      if (client.status !== 'wait' && client.status !== 'end') {
        try {
          await client.quit();
        } catch {
          client.disconnect();
        }
      }
    }
    if (this.subClient) {
      const client = this.subClient;
      this.subClient = null;
      if (client.status !== 'wait' && client.status !== 'end') {
        try {
          await client.quit();
        } catch {
          client.disconnect();
        }
      }
    }
    this.adapterConstructor = null;
  }
}

export async function attachRealtimeAdapter(app: {
  useWebSocketAdapter: (adapter: IoAdapter) => unknown;
  get: <T>(token: new (...args: never[]) => T) => T;
} & INestApplicationContext): Promise<RedisIoAdapter> {
  const adapter = new RedisIoAdapter(app);
  await adapter.connectToRedis();
  app.useWebSocketAdapter(adapter);
  return adapter;
}
