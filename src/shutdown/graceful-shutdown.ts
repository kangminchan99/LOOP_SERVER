import type { INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import type { ShutdownState } from './shutdown-state.service';

const SHUTDOWN_TIMEOUT_MS = 25_000;

export function createShutdownHandler(
  app: Pick<INestApplication, 'close'>,
  shutdown: ShutdownState,
  closeWorkers: () => Promise<void>,
  terminate: (code: number) => void = (code) => process.exit(code),
): (signal: NodeJS.Signals) => Promise<void> {
  const logger = new Logger('GracefulShutdown');
  let pending: Promise<void> | undefined;

  async function close(signal: NodeJS.Signals): Promise<void> {
    shutdown.startDraining();
    logger.log(`${signal}: 종료 준비 시작`);

    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      logger.error('25초 내 종료하지 못해 프로세스를 종료합니다.');
      terminate(1);
    }, SHUTDOWN_TIMEOUT_MS);

    try {
      // Keep the DB and cache available until both requests and jobs settle.
      await Promise.all([shutdown.waitForIdle(), closeWorkers()]);
      if (expired) return;
      await app.close();
      if (!expired) logger.log('진행 중인 작업과 연결 정리 완료');
    } catch {
      if (!expired) {
        logger.error('정상 종료에 실패해 프로세스를 종료합니다.');
        terminate(1);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return (signal) => (pending ??= close(signal));
}
