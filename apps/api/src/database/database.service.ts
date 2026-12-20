import {
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly pool: Pool | null;

  constructor(config: ConfigService) {
    const connectionString = config.get<string>('DATABASE_URL');
    this.pool = connectionString
      ? new Pool({ connectionString, max: 10 })
      : null;
  }

  getPool(): Pool {
    if (!this.pool) {
      throw new ServiceUnavailableException(
        'Database access is not configured. Set DATABASE_URL to enable world APIs.',
      );
    }
    return this.pool;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}
