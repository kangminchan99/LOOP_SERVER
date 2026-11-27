import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as ts from 'typescript';

// AppModule을 import하면 환경설정과 외부 연결 코드가 실행될 수 있으므로
// 실제 소스의 AST만 읽어서 정적 배선을 검증한다.
const appModulePath = resolve(__dirname, '../app.module.ts');
const source = ts.createSourceFile(
  appModulePath,
  readFileSync(appModulePath, 'utf8'),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);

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

function getValueImport(
  importedName: string,
  modulePath: string,
  target = source,
): string {
  const matches = target.statements
    .filter(ts.isImportDeclaration)
    .flatMap((declaration) => {
      const clause = declaration.importClause;
      const bindings = clause?.namedBindings;
      if (!clause || !bindings || !ts.isNamedImports(bindings)) return [];

      return bindings.elements
        .filter(
          (specifier) =>
            (specifier.propertyName ?? specifier.name).text === importedName,
        )
        .map((specifier) => ({ declaration, clause, specifier }));
    });

  expect(matches).toHaveLength(1);
  const { declaration, clause, specifier } = matches[0];
  expect(ts.isStringLiteral(declaration.moduleSpecifier)).toBe(true);
  expect((declaration.moduleSpecifier as ts.StringLiteral).text).toBe(
    modulePath,
  );
  expect(clause.isTypeOnly).toBe(false);
  expect(specifier.isTypeOnly).toBe(false);
  return specifier.name.text;
}

function getProperty(
  object: ts.ObjectLiteralExpression,
  name: string,
): ts.Expression {
  const properties = object.properties.filter(
    (property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      property.name.text === name,
  );

  expect(properties).toHaveLength(1);
  return properties[0].initializer;
}

function asObject(expression: ts.Expression): ts.ObjectLiteralExpression {
  expect(ts.isObjectLiteralExpression(expression)).toBe(true);
  return expression as ts.ObjectLiteralExpression;
}

function getModuleArray(
  name: string,
  target = source,
  className = 'AppModule',
): ts.ArrayLiteralExpression {
  const moduleName = getValueImport('Module', '@nestjs/common', target);
  const classes = target.statements.filter(
    (statement): statement is ts.ClassDeclaration =>
      ts.isClassDeclaration(statement) && statement.name?.text === className,
  );
  expect(classes).toHaveLength(1);

  const decorators = (ts.getDecorators(classes[0]) ?? []).filter(
    (decorator) =>
      ts.isCallExpression(decorator.expression) &&
      ts.isIdentifier(decorator.expression.expression) &&
      decorator.expression.expression.text === moduleName,
  );
  expect(decorators).toHaveLength(1);
  const decorator = decorators[0].expression as ts.CallExpression;
  expect(decorator.arguments).toHaveLength(1);
  const array = getProperty(asObject(decorator.arguments[0]), name);
  expect(ts.isArrayLiteralExpression(array)).toBe(true);
  return array as ts.ArrayLiteralExpression;
}

function getBullRootCall(): ts.CallExpression {
  const bullModuleName = getValueImport('BullModule', '@nestjs/bullmq');
  const calls = findNodes(source, ts.isCallExpression).filter(
    (call) =>
      ts.isPropertyAccessExpression(call.expression) &&
      ts.isIdentifier(call.expression.expression) &&
      call.expression.expression.text === bullModuleName &&
      call.expression.name.text === 'forRootAsync',
  );

  expect(calls).toHaveLength(1);
  return calls[0];
}

describe('AppModule의 Worker 정적 배선', () => {
  it('음성 정리 큐 모듈을 실제 AppModule imports에 한 번만 연결한다', () => {
    const moduleName = getValueImport(
      'PostAudioCleanupQueueModule',
      './queues/post-audio-cleanup-queue/post-audio-cleanup-queue.module',
    );
    expect(
      getModuleArray('imports').elements.filter(
        (item) => ts.isIdentifier(item) && item.text === moduleName,
      ),
    ).toHaveLength(1);
  });

  it('음성 큐 모듈이 Processor와 스케줄 서비스를 등록하고 서비스를 공개한다', () => {
    const path = resolve(
      __dirname,
      '../queues/post-audio-cleanup-queue/post-audio-cleanup-queue.module.ts',
    );
    const target = ts.createSourceFile(
      path,
      readFileSync(path, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const serviceName = getValueImport(
      'PostAudioCleanupQueueService',
      './services/post-audio-cleanup-queue.service',
      target,
    );
    const processorName = getValueImport(
      'PostAudioCleanupProcessor',
      './processors/post-audio-cleanup.processor',
      target,
    );
    const providers = getModuleArray(
      'providers',
      target,
      'PostAudioCleanupQueueModule',
    );
    for (const name of [serviceName, processorName]) {
      expect(
        providers.elements.filter(
          (item) => ts.isIdentifier(item) && item.text === name,
        ),
      ).toHaveLength(1);
    }
    const exports = getModuleArray(
      'exports',
      target,
      'PostAudioCleanupQueueModule',
    );
    expect(
      exports.elements.filter(
        (item) => ts.isIdentifier(item) && item.text === serviceName,
      ),
    ).toHaveLength(1);
  });

  it('BullModule.forRootAsync를 한 번만 호출하고 실제 모듈 imports에 등록한다', () => {
    const call = getBullRootCall();

    expect(
      getModuleArray('imports').elements.filter((item) => item === call),
    ).toHaveLength(1);
  });

  it('팩터리 반환값이 아닌 최상위 extraOptions에 manualRegistration: true를 둔다', () => {
    const call = getBullRootCall();
    expect(call.arguments).toHaveLength(1);
    const options = asObject(call.arguments[0]);
    const extraOptions = asObject(getProperty(options, 'extraOptions'));

    // 뒤의 spread로 명시된 안전 설정이 덮어써지는 것도 허용하지 않는다.
    expect(options.properties.some(ts.isSpreadAssignment)).toBe(false);
    expect(extraOptions.properties.some(ts.isSpreadAssignment)).toBe(false);
    expect(getProperty(extraOptions, 'manualRegistration').kind).toBe(
      ts.SyntaxKind.TrueKeyword,
    );
  });

  it('WorkerStartupService를 실제 서비스 경로에서 값으로 import한다', () => {
    expect(
      getValueImport(
        'WorkerStartupService',
        './queues/services/worker-startup.service',
      ),
    ).toBeTruthy();
  });

  it('WorkerStartupService를 AppModule provider로 한 번만 등록한다', () => {
    const serviceName = getValueImport(
      'WorkerStartupService',
      './queues/services/worker-startup.service',
    );
    const providers = getModuleArray('providers');
    const references = findNodes(providers, ts.isIdentifier).filter(
      (identifier) => identifier.text === serviceName,
    );

    expect(references).toHaveLength(1);
    expect(
      providers.elements.filter(
        (provider) =>
          ts.isIdentifier(provider) && provider.text === serviceName,
      ),
    ).toHaveLength(1);
  });
});
