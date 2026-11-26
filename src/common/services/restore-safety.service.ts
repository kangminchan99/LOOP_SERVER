import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { getRestoreMode } from '../../config/restore.config';

// 읽기 전용 기본값과 실제 연결 계정의 권한을 함께 검사한다.
export const RESTORE_DATABASE_SAFETY_SQL = `
SELECT
  current_setting('default_transaction_read_only') AS default_read_only,
  current_setting('transaction_read_only') AS transaction_read_only,
  EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = current_user
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication)
  ) AS elevated_role,
  has_database_privilege(current_user, current_database(), 'CREATE') AS database_create,
  EXISTS (
    SELECT 1 FROM pg_namespace n
    WHERE n.nspname !~ '^pg_'
      AND n.nspname <> 'information_schema'
      AND has_schema_privilege(current_user, n.oid, 'CREATE')
  ) AS writable_schemas,
  EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname !~ '^pg_'
      AND n.nspname <> 'information_schema'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND has_table_privilege(
        current_user, c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
      )
  ) AS writable_tables,
  EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname !~ '^pg_'
      AND n.nspname <> 'information_schema'
      AND c.relkind = 'S'
      AND has_sequence_privilege(current_user, c.oid, 'USAGE,UPDATE')
  ) AS writable_sequences
`;

@Injectable()
export class RestoreSafetyService implements OnModuleInit {
  private readonly logger = new Logger(RestoreSafetyService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!getRestoreMode(this.config)) return;

    const rows: unknown = await this.dataSource.query(
      RESTORE_DATABASE_SAFETY_SQL,
    );
    const row: unknown =
      Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
    if (
      typeof row !== 'object' ||
      row === null ||
      !('default_read_only' in row) ||
      row.default_read_only !== 'on' ||
      !('transaction_read_only' in row) ||
      row.transaction_read_only !== 'on' ||
      !('elevated_role' in row) ||
      row.elevated_role !== false ||
      !('database_create' in row) ||
      row.database_create !== false ||
      !('writable_schemas' in row) ||
      row.writable_schemas !== false ||
      !('writable_tables' in row) ||
      row.writable_tables !== false ||
      !('writable_sequences' in row) ||
      row.writable_sequences !== false
    ) {
      throw new Error(
        '복원 검증 DB의 읽기 전용 설정과 전용 계정 권한을 확인하세요. 서버 시작을 중단합니다.',
      );
    }

    this.logger.warn(
      '복원 검증 모드: 읽기 전용 DB와 변경 요청 차단을 사용합니다.',
    );
  }
}
