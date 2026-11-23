import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePostAudioAttachments1795405569191 implements MigrationInterface {
  name = 'CreatePostAudioAttachments1795405569191';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 음성 첨부 ID 생성에 사용하는 UUID 함수를 준비한다.
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);

    await queryRunner.query(`
    CREATE TABLE "post_audio_attachments" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "ownerId" integer,
        "objectKey" character varying(512) NOT NULL,
        "durationMs" integer,
        "sizeBytes" integer,
        "status" character varying(16) NOT NULL DEFAULT 'UPLOADING',
        "postId" integer,
        "expiresAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL,
        "createdAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP(3) WITH TIME ZONE NOT NULL DEFAULT now(),

        CONSTRAINT "PK_be39988277d1b56cd2860f6fb5e"
        PRIMARY KEY ("id"),

        CONSTRAINT "UQ_d2d8475090b73521362d09ef3cb"
        UNIQUE ("objectKey"),

        CONSTRAINT "REL_9d410fa772a93c0772ff7de9eb"
        UNIQUE ("postId"),

        CONSTRAINT "CHK_post_audio_status"
        CHECK ("status" IN ('UPLOADING', 'READY', 'ATTACHED', 'DELETING')),

        CONSTRAINT "CHK_post_audio_size"
        CHECK ("sizeBytes" > 0 AND "sizeBytes" <= 2097152),

        CONSTRAINT "CHK_post_audio_duration"
        CHECK ("durationMs" > 0 AND "durationMs" <= 60000)
    )
    `);

    await queryRunner.query(
      `CREATE INDEX "IDX_post_audio_owner" ON "post_audio_attachments" ("ownerId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_post_audio_status_expires" ON "post_audio_attachments" ("status", "expiresAt") `,
    );
    await queryRunner.query(
      `ALTER TABLE "post_audio_attachments" ADD CONSTRAINT "FK_b4ecf16cc8deb7873879f131920" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "post_audio_attachments" ADD CONSTRAINT "FK_9d410fa772a93c0772ff7de9eb8" FOREIGN KEY ("postId") REFERENCES "posts"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "post_audio_attachments" DROP CONSTRAINT "FK_9d410fa772a93c0772ff7de9eb8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "post_audio_attachments" DROP CONSTRAINT "FK_b4ecf16cc8deb7873879f131920"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_post_audio_status_expires"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_post_audio_owner"`);
    await queryRunner.query(`DROP TABLE "post_audio_attachments"`);
  }
}
