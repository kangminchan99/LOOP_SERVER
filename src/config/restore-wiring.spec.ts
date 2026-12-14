import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as ts from 'typescript';

// AppModule・main・.env를 실행하지 않고 실제 배선의 AST만 확인한다.
function readSource(relativePath: string): ts.SourceFile {
  const path = resolve(__dirname, relativePath);
  return ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
}

const appSource = readSource('../app.module.ts');
const mainSource = readSource('../main.ts');

function only<T>(items: readonly T[]): T {
  expect(items).toHaveLength(1);
  return items[0];
}

function findNodes<T extends ts.Node>(
  node: ts.Node,
  predicate: (candidate: ts.Node) => candidate is T,
): T[] {
  const matches: T[] = [];
  function visit(candidate: ts.Node): void {
    if (predicate(candidate)) matches.push(candidate);
    ts.forEachChild(candidate, visit);
  }
  visit(node);
  return matches;
}

function valueImport(
  source: ts.SourceFile,
  name: string,
  modulePath: string,
): string {
  const { declaration, clause, specifier } = only(
    source.statements.filter(ts.isImportDeclaration).flatMap((declaration) => {
      const clause = declaration.importClause;
      const bindings = clause?.namedBindings;
      if (!clause || !bindings || !ts.isNamedImports(bindings)) return [];
      return bindings.elements
        .filter((item) => (item.propertyName ?? item.name).text === name)
        .map((specifier) => ({ declaration, clause, specifier }));
    }),
  );
  expect(ts.isStringLiteral(declaration.moduleSpecifier)).toBe(true);
  expect((declaration.moduleSpecifier as ts.StringLiteral).text).toBe(
    modulePath,
  );
  expect(clause.isTypeOnly || specifier.isTypeOnly).toBe(false);
  return specifier.name.text;
}

function asObject(node: ts.Node): ts.ObjectLiteralExpression {
  if (!ts.isObjectLiteralExpression(node)) {
    throw new Error('Expected an explicit configuration object.');
  }
  expect(node.properties.some(ts.isSpreadAssignment)).toBe(false);
  return node;
}

function property(object: ts.ObjectLiteralExpression, name: string) {
  return only(
    object.properties.filter(
      (item): item is ts.PropertyAssignment =>
        ts.isPropertyAssignment(item) &&
        (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) &&
        item.name.text === name,
    ),
  ).initializer;
}

function moduleArray(name: string): ts.ArrayLiteralExpression {
  const moduleName = valueImport(appSource, 'Module', '@nestjs/common');
  const appClass = only(
    appSource.statements.filter(
      (item): item is ts.ClassDeclaration =>
        ts.isClassDeclaration(item) && item.name?.text === 'AppModule',
    ),
  );
  const decorator = only(
    (ts.getDecorators(appClass) ?? []).filter(
      (item) =>
        ts.isCallExpression(item.expression) &&
        ts.isIdentifier(item.expression.expression) &&
        item.expression.expression.text === moduleName,
    ),
  ).expression as ts.CallExpression;
  const array = property(asObject(only(decorator.arguments)), name);
  if (!ts.isArrayLiteralExpression(array)) {
    throw new Error(`Expected an explicit Module ${name} array.`);
  }
  return array;
}

function rootOptions(moduleName: string, modulePath: string, method: string) {
  const importedName = valueImport(appSource, moduleName, modulePath);
  const call = only(
    findNodes(appSource, ts.isCallExpression).filter(
      (item) =>
        ts.isPropertyAccessExpression(item.expression) &&
        ts.isIdentifier(item.expression.expression) &&
        item.expression.expression.text === importedName &&
        item.expression.name.text === method,
    ),
  );
  expect(
    moduleArray('imports').elements.filter((item) => item === call),
  ).toHaveLength(1);
  return asObject(only(call.arguments));
}

describe('복원 검증 서버의 정적 배선', () => {
  it('전역 ConfigModule에 복원 환경 검증을 연결한다', () => {
    const validate = valueImport(
      appSource,
      'validateRestoreEnvironment',
      './config/restore.config',
    );
    const options = rootOptions('ConfigModule', '@nestjs/config', 'forRoot');

    expect(property(options, 'validate').getText()).toBe(validate);
    expect(property(options, 'isGlobal').kind).toBe(ts.SyntaxKind.TrueKeyword);
  });

  it('ENV_FILE_PATH를 우선하고 기존 NODE_ENV별 파일 선택을 유지한다', () => {
    const options = rootOptions('ConfigModule', '@nestjs/config', 'forRoot');
    const path = property(options, 'envFilePath');

    expect(ts.isBinaryExpression(path)).toBe(true);
    expect(path.getText().replace(/\s/g, '')).toBe(
      "process.env.ENV_FILE_PATH??`.env.${process.env.NODE_ENV||'development'}`",
    );
  });

  it('TypeORM에 ConfigService와 안전한 DB 옵션 팩터리를 주입한다', () => {
    const factory = valueImport(
      appSource,
      'createDatabaseOptions',
      './config/database.config',
    );
    const config = valueImport(appSource, 'ConfigService', '@nestjs/config');
    const options = rootOptions(
      'TypeOrmModule',
      '@nestjs/typeorm',
      'forRootAsync',
    );

    expect(property(options, 'useFactory').getText()).toBe(factory);
    expect(property(options, 'inject').getText()).toBe(`[${config}]`);
  });

  it('복원 Guard를 전역으로 한 번, 복원 안전 검사를 provider로 한 번 등록한다', () => {
    const guard = valueImport(
      appSource,
      'RestoreReadOnlyGuard',
      './common/guards/restore-read-only.guard',
    );
    const appGuard = valueImport(appSource, 'APP_GUARD', '@nestjs/core');
    const safety = valueImport(
      appSource,
      'RestoreSafetyService',
      './common/services/restore-safety.service',
    );
    const providers = moduleArray('providers');
    const guardProvider = only(
      providers.elements
        .filter(ts.isObjectLiteralExpression)
        .filter((item) =>
          item.properties.some(
            (entry) =>
              ts.isPropertyAssignment(entry) &&
              entry.name.getText() === 'useClass' &&
              entry.initializer.getText() === guard,
          ),
        ),
    );

    expect(property(asObject(guardProvider), 'provide').getText()).toBe(
      appGuard,
    );
    for (const name of [guard, safety]) {
      expect(
        findNodes(providers, ts.isIdentifier).filter(
          (item) => item.text === name,
        ),
      ).toHaveLength(1);
    }
    expect(
      providers.elements.filter(
        (item) => ts.isIdentifier(item) && item.text === safety,
      ),
    ).toHaveLength(1);
  });

  it('BullMQ 팩터리에서 실제 복원 설정으로 메타데이터 갱신을 중지한다', () => {
    const restoreMode = valueImport(
      appSource,
      'getRestoreMode',
      './config/restore.config',
    );
    const options = rootOptions('BullModule', '@nestjs/bullmq', 'forRootAsync');
    const redisOptions = valueImport(
      appSource,
      'createRedisConnectionOptions',
      './config/redis.config',
    );
    const factory = property(options, 'useFactory');
    if (!ts.isArrowFunction(factory))
      throw new Error('Expected a BullMQ factory.');
    const config = only(factory.parameters).name.getText();
    const body = ts.isParenthesizedExpression(factory.body)
      ? factory.body.expression
      : factory.body;

    expect(property(asObject(body), 'skipMetasUpdate').getText()).toBe(
      `${restoreMode}(${config})`,
    );
    expect(property(asObject(body), 'connection').getText()).toBe(
      `${redisOptions}(${config})`,
    );
  });

  it('main은 복원 모드에서만 loopback에 listen하고 일반 실행은 유지한다', () => {
    const restoreMode = valueImport(
      mainSource,
      'getRestoreMode',
      './config/restore.config',
    );
    const branch = only(
      findNodes(mainSource, ts.isIfStatement).filter(
        (item) =>
          ts.isCallExpression(item.expression) &&
          ts.isIdentifier(item.expression.expression) &&
          item.expression.expression.text === restoreMode,
      ),
    );
    expect(branch.expression.getText()).toBe(`${restoreMode}(configService)`);
    if (!branch.elseStatement)
      throw new Error('Expected the normal listen branch.');
    const listenCalls = (node: ts.Node) =>
      findNodes(node, ts.isCallExpression).filter(
        (item) =>
          ts.isPropertyAccessExpression(item.expression) &&
          item.expression.expression.getText() === 'app' &&
          item.expression.name.text === 'listen',
      );
    const restoreListen = only(listenCalls(branch.thenStatement));
    const normalListen = only(listenCalls(branch.elseStatement));

    expect(listenCalls(mainSource)).toHaveLength(2);
    expect(restoreListen.arguments.map((item) => item.getText())).toEqual([
      'process.env.PORT ?? 3000',
      "'127.0.0.1'",
    ]);
    expect(normalListen.arguments.map((item) => item.getText())).toEqual([
      'process.env.PORT ?? 3000',
    ]);
  });

  it('start:restore는 환경 파일과 모든 안전 플래그를 셸에서 강제한다', () => {
    const manifest: unknown = JSON.parse(
      readFileSync(resolve(__dirname, '../../package.json'), 'utf8'),
    );
    if (
      typeof manifest !== 'object' ||
      manifest === null ||
      !('scripts' in manifest) ||
      typeof manifest.scripts !== 'object' ||
      manifest.scripts === null ||
      !('start:restore' in manifest.scripts) ||
      typeof manifest.scripts['start:restore'] !== 'string'
    ) {
      throw new Error('Expected a start:restore package script.');
    }
    const tokens = manifest.scripts['start:restore'].trim().split(/\s+/);
    const forced = [
      'NODE_ENV=production',
      'ENV_FILE_PATH=.env.restore',
      'RESTORE_MODE=true',
      'WORKERS_ENABLED=false',
      'EXTERNAL_EFFECTS_ENABLED=false',
      'DB_SYNC=false',
    ];

    expect(tokens.slice(-2)).toEqual(['node', 'dist/main']);
    expect(tokens.slice(0, -2)).toHaveLength(forced.length);
    expect(tokens.slice(0, -2)).toEqual(expect.arrayContaining(forced));
  });
});
