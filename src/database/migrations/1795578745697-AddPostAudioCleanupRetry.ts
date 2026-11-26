import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPostAudioCleanupRetry1795578745697 implements MigrationInterface {
  name = 'AddPostAudioCleanupRetry1795578745697';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "post_audio_attachments" ADD "cleanupAttempts" integer NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "post_audio_attachments" ADD "cleanupNextAttemptAt" TIMESTAMP(3) WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "post_audio_attachments" ADD CONSTRAINT "CHK_post_audio_cleanup_attempts" CHECK ("cleanupAttempts" >= 0)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "post_audio_attachments" DROP CONSTRAINT "CHK_post_audio_cleanup_attempts"`,
    );
    await queryRunner.query(
      `ALTER TABLE "post_audio_attachments" DROP COLUMN "cleanupNextAttemptAt"`,
    );
    await queryRunner.query(
      `ALTER TABLE "post_audio_attachments" DROP COLUMN "cleanupAttempts"`,
    );
  }
}
