import 'reflect-metadata';
import { createProductionMigrationDataSource } from './production-migration.config';

// 배포 실행 환경이 주입한 값만 사용한다. 이 파일을 읽는 것만으로 DB에 접속하지 않는다.
export default createProductionMigrationDataSource(process.env);
