import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePostsForAudioTests1795405210519 implements MigrationInterface {
  name = 'CreatePostsForAudioTests1795405210519';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "posts" ("id" SERIAL NOT NULL, "title" character varying(100) NOT NULL, "content" text NOT NULL, "authorId" integer NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT now(), "summary" text, "summaryStatus" character varying(20) NOT NULL DEFAULT 'PENDING', "summaryError" character varying(100), "summaryGeneratedAt" TIMESTAMP WITH TIME ZONE, CONSTRAINT "PK_2829ac61eff60fcec60d7274b9e" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c5a322ad12a7bf95460c958e80" ON "posts" ("authorId") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_fccf8ad12448a532feb8127280" ON "posts" ("createdAt", "id") `,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_fccf8ad12448a532feb8127280"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c5a322ad12a7bf95460c958e80"`,
    );
    await queryRunner.query(`DROP TABLE "posts"`);
  }
}
