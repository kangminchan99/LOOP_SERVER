# NestJS 서버 구축

## 사용자 차단·해제와 콘텐츠 페이지네이션

- [서버 설계·API·구현 순서·검증 가이드](docs/user-blocking.md)
- 상태: 문서 단계. 차단 API·조회 필터·앱 화면은 아직 구현하지 않았다.
- 본인 차단 목록과 해제를 제공하며, 차단 작성자의 게시글·검색·댓글은 SQL에서 제외한 뒤 커서 페이지네이션한다.
- 공개 조회의 선택적 인증, 공용 Redis 캐시 분리, Flutter 로컬 캐시·오래된 응답 무효화, 채팅·알림 정책까지 단계적으로 적용한다.

## 가짜 사용자 기반 성능·장애 테스트 계획

- [실서비스 성능 테스트 환경·단계별 진행 가이드](docs/realistic-load-testing.md)
- 상태: 문서 작성. 전용 성능 환경·시드·가상 사용자 스크립트는 아직 구현하거나 실행하지 않았다.
- 개발/통합 DB와 분리한 실제 API 서버에서 다양한 가짜 계정의 읽기·쓰기·쿠폰 경합을 검증한다.
- 데이터 분포, p95/p99, DB·캐시·큐 병목, 정합성·복구와 Flutter 병행 측정을 함께 다룬다.

## 선착순 이벤트·한정 쿠폰 발급

- [설계·단계별 구현·동시성 검증 가이드](docs/limited-coupon-events.md)
- 상태: 설계 단계 / 미구현. 문서부터 정리하며 아직 API·DB를 변경하지 않는다.
- 1차는 이벤트별 한정 수량·계정별 1장 발급과 내 쿠폰 조회다. PostgreSQL 트랜잭션·행 잠금·유니크 제약으로 중복/초과 발급을 방어한다.
- 순서: 격리 DB·마이그레이션 → 엔티티·제약 → DTO·Repository → 관리자 API → 발급 → 조회·복구 → 동시성·부하 검증 → Flutter → 관리자 웹.
- 포인트 교환은 후속 단계다. 기존 출석·포인트 갱신과 User 전체 저장 경로를 정리한 뒤 연결한다.

## 관리자 게시글 삭제

- [관리자 게시글 삭제 단계별 가이드](docs/admin-post-delete.md)
- 상태: 기본 구현 반영. 사용자 동작 확인 완료 보고; 세부 검증 범위는 가이드 참고.
- 기존 앱의 작성자 전용 삭제 API를 유지하고 관리자 전용 API를 추가했다.

## 관리자 댓글 삭제 구현 계획

- [관리자 댓글 삭제 단계별 가이드](docs/admin-comment-delete.md)
- 상태: 구현 전. 소스 코드는 사용자가 한 단계씩 직접 수정한다.
- 기존 앱의 작성자 전용 삭제 권한을 유지하고 관리자 전용 API를 추가할 예정이다.

## 0.pgAdmin & Swagger

- pgAdmin: http://localhost:5050
  아이디: admin@example.com
  비밀번호: admin
- Swagger: http://localhost:3000/api-docs

## 1. NestJS CLI 설치

1. npm i -g @nestjs/cli

## 2. NestJS 프로젝트 생성

1. nest new . --skip-git
2. package manager: npm 선택

## 3. 필요 패키지 설치

[DB]
npm install @nestjs/typeorm typeorm pg

[인증]
npm install @nestjs/jwt @nestjs/passport passport passport-jwt bcrypt
npm install -D @types/passport-jwt @types/bcrypt

[환경변수]
npm install @nestjs/config

[유효성 검증]
npm install class-validator class-transformer

[파일 업로드 (S3)]
npm install @aws-sdk/client-s3 multer
npm install -D @types/multer

## 4. 환경변수 파일 생성

1. .env.development, .env.production, .env.example 파일 3개 생성
   [.env.development]
   NODE_ENV=development

DB_HOST=localhost
DB_PORT=5432
DB_USER=loop
DB_PASSWORD=loop1234
DB_NAME=loop_db

JWT_SECRET=dev_jwt_secret_key
JWT_EXPIRES_IN=15m
JWT_REFRESH_SECRET=dev_refresh_secret
JWT_REFRESH_EXPIRES_IN=7d

AWS_REGION=ap-northeast-2
AWS_ACCESS_KEY_ID=your_access_key
AWS_SECRET_ACCESS_KEY=your_secret_key
AWS_S3_BUCKET=loop-bucket-dev

## 5. package.json 실행 스크립트 수정

"start": "NODE_ENV=development nest start",
"start:dev": "NODE_ENV=development nest start --watch",
"start:debug": "NODE_ENV=development nest start --debug --watch",
"start:prod": "NODE_ENV=production node dist/main",

## 6. Docker Compose 파일 생성

[docker-compose.yml]
version: '3.8'
services:
postgres:
image: postgres:16
environment:
POSTGRES_USER: loop
POSTGRES_PASSWORD: loop1234
POSTGRES_DB: loop_db
ports: - '5432:5432'
volumes: - postgres_data:/var/lib/postgresql/data

volumes:
postgres_data:

## 7. Docker로 PostgreSQL 실행

[-d: 백그라운드에서 실행하여 터미널을 계속 점유 x]
docker compose up -d

## 8. NestJS와 DB 연결 설정

[NestJS .env 파일을 읽고 DB에 연결하도록 app.module.ts를 수정]

### 8-1. ConfigModule 추가 (환경변수 로드)

import { ConfigModule } from '@nestjs/config';

[app.module.ts의 imports: [] 안에 추가]
ConfigModule.forRoot({
envFilePath: `.env.${process.env.NODE_ENV || 'development'}`,
isGlobal: true,
}),

envFilePath → NODE_ENV 값에 따라 .env.development 또는 .env.production을 자동으로 읽음
isGlobal: true → 모든 모듈에서 별도 import 없이 환경변수 사용 가능

### 8-2 TypeOrmModule 추가 (DB 연결)

import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

[app.module.ts의 imports: [] 안에 추가]
TypeOrmModule.forRootAsync({
imports: [ConfigModule],
inject: [ConfigService],
useFactory: (config: ConfigService) => ({
type: 'postgres',
host: config.get('DB_HOST'),
port: config.get<number>('DB_PORT'),
username: config.get('DB_USER'),
password: config.get('DB_PASSWORD'),
database: config.get('DB_NAME'),
entities: [__dirname + '/**/*.entity{.ts,.js}'],
synchronize: config.get('NODE_ENV') !== 'production',
}),
}),

forRootAsync → 환경변수가 로드된 후 DB 연결하도록 비동기로 설정
entities → \*.entity.ts 파일을 자동으로 찾아서 DB 테이블로 등록
synchronize → 개발 환경에서만 Entity 바뀌면 DB에 자동 반영 (운영은 false)

## 9. 서버 실행 및 DB 연결 확인

npm run start:dev

## 10. User Entity 생성

src/users/entities/user.entity.ts

## 11. User 모듈/서비스/컨트롤러 생성

### User 모듈/서비스/컨트롤러 자동 생성

<!-- Module: 묶음(기능 단위의 독립 공간) -->

nest g module users

<!-- Service: 실제 동작(비즈니스 로직) -->

nest g service users/services/users

<!-- Controller: HTTP 요청/응답 처리 -->

nest g controller users/controllers/users

## 12. User CRUD 기본 구현

### users.module.ts에 Entity, Service, Controller 등록

### UsersService 구현

### UserController 구현

## 13. Swagger 구현 및 설정 추가

npm install @nestjs/swagger swagger-ui-express

## 14. Auth(인증) 모듈 구현

Auth 모듈 생성

- nest g module auth
- nest g service auth/services/auth
- nest g controller auth/controllers/auth

회원가입 시 비밀번호 해시(bcrypt)
로그인 시 비밀번호 검증
Access/Refresh 토큰 발급
JWT Guard로 보호 API 적용
Swagger에 Bearer 인증 버튼 연결

## 15. Posts(게시글) 기능 구현

<!-- 게시글 기능의 묶음 생성(관련 컨트롤러/서비스/엔티티를 한 도메인으로 관리) -->

nest g module posts

<!-- 비즈니스 로직 담당 클래스 생성(게시글 생성, 수정, 삭제 등 DB 레포 호출) -->

nest g service posts/services/posts

<!-- HTTP 요청/응답 입구 생성 -->

nest g controller posts/controllers/posts

## 16. Post 엔티티 만들기

- src/posts/entities/post.entity.ts

## 17. Post 엔티티를 posts 모듈에 연결

@Module({

   <!-- TypeORM에게 Post 엔티티를 대상으로 한 Repository를 생성하라고 알려줌 -->

imports: [TypeOrmModule.forFeature([Post])],
providers: [PostsService],
controllers: [PostsController],
})

## 18. CreatePostDto 만들기

<!-- 서비스 DTO 작성 단계 -->

- src/posts/dto/create-post.dto.ts

## 19. PostsService에 글쓰기 로직 추가

- posts.service.ts

## 20. 컨트롤러에 글쓰기 API 연결

- posts.controller.ts

## 21. 응답 DTO 분리

- src/posts/dto/post-response.dto.ts

컨트롤러 응답 타입 교체 (posts.controller.ts)

## 22. AWS S3 프로필 이미지 업로드 및 연동

- 1. AWS SDK 패키지 설치 npm (install @aws-sdk/client-s3 multer @types/multer uuid @types/uuid)
- 2. AWS IAM 키 발급 (root)
     root 계정 → IAM → 사용자 생성
     이름: admin (또는 본인 이름)
     권한: AdministratorAccess
     액세스 키 발급 후 저장
- 3. IAM 로그인 후 S3 버킷 생성
- 4. env.development에 액세스 키, 리전, 버킷 추가
- 5. 이미지 업로드 모듈/서비스/컨트롤러 생성
     nest g module upload
     nest g service upload/services/upload
     nest g controller upload/controllers/upload

## 22-1. Presigned URL 생성 준비

npm install @aws-sdk/s3-request-presigner

## 22-2. CloudFront CDN 적용 계획

[목표]

S3에 저장된 프로필 이미지/게시글 이미지를 앱에서 직접 S3 URL로 조회하지 않고, CloudFront CDN URL로 조회하도록 변경한다.

```txt
현재 구조
Flutter App → S3 URL

목표 구조
Flutter App → CloudFront CDN → S3
```

[왜 적용하는가]

- 이미지 로딩 속도 개선
- S3 직접 노출 최소화
- 동일 이미지 반복 요청 시 CloudFront 캐시 사용
- 운영 환경에서 이미지/정적 파일 전달 구조를 실무 방식에 가깝게 개선

[적용 순서]

1. S3 버킷 상태 확인
   - 현재 업로드 경로 확인
   - 프로필 이미지 key 구조 확인
   - 게시글 이미지 key 구조 확인

2. CloudFront Distribution 생성

   AWS 콘솔 → CloudFront → Create distribution
   - Origin domain: 기존 S3 버킷 선택
   - Viewer protocol policy: Redirect HTTP to HTTPS
   - Allowed HTTP methods: GET, HEAD
   - Cache policy: CachingOptimized

3. S3 접근 정책 결정

   개발 단계에서는 둘 중 하나 선택:
   - 간단한 방식: S3 public read 유지 + CloudFront 연결
   - 실무 권장 방식: S3 private + CloudFront OAC(Origin Access Control)로만 접근 허용

   최종 목표는 S3 private + CloudFront OAC 구조.

4. 환경변수 추가

   `.env.development`, `.env.production`, `.env.example`에 추가:

   ```env
   CLOUDFRONT_DOMAIN=
   ```

   예시:

   ```env
   CLOUDFRONT_DOMAIN=https://dxxxxx.cloudfront.net
   ```

5. 서버 응답 URL 변경

   현재 S3 URL을 그대로 DB/응답에 내려주고 있다면, 조회 응답에서는 CloudFront URL로 변환한다.

   예시:

   ```txt
   S3 key: profiles/user-1.png
   응답 URL: https://dxxxxx.cloudfront.net/profiles/user-1.png
   ```

   실무적으로는 DB에 전체 URL보다 S3 key만 저장하는 방식이 좋다.

   ```txt
   DB 저장: profiles/user-1.png
   API 응답: CLOUDFRONT_DOMAIN + / + imageKey
   ```

6. UploadService 수정 방향
   - S3 업로드는 그대로 유지
   - 업로드 결과로 S3 URL 대신 `key` 또는 CloudFront URL 반환
   - User/Post 응답 DTO에서 CloudFront URL 조립

7. Flutter 앱 수정 방향
   - 앱은 서버가 내려주는 `profileImageUrl`, `postImageUrl`을 그대로 사용
   - Flutter는 S3/CloudFront 여부를 몰라도 되게 만든다
   - `cached_network_image`는 그대로 사용 가능

8. 캐시 무효화 전략

   이미지 파일명을 매번 새 UUID로 만들면 CloudFront invalidation을 자주 하지 않아도 된다.

   추천:

   ```txt
   profiles/{userId}/{uuid}.jpg
   posts/{postId}/{uuid}.jpg
   ```

   같은 key로 이미지를 덮어쓰는 방식은 캐시 때문에 앱에서 오래된 이미지가 보일 수 있다.

9. 배포 후 확인
   - CloudFront URL로 이미지 조회되는지 확인
   - S3 URL 직접 접근 차단 여부 확인
   - Flutter 앱에서 이미지 로딩 확인
   - 캐시 적용 후 재요청 속도 확인

[주의사항]

- CloudFront는 생성 후 배포 완료까지 시간이 걸릴 수 있다.
- S3를 private으로 바꾸기 전, CloudFront OAC 접근이 정상 동작하는지 먼저 확인한다.
- 이미지 수정이 잦은 경우 같은 파일명 재사용보다 UUID 기반 새 key 저장이 안전하다.
- CloudFront 비용이 발생할 수 있으므로 개인 실습 시 사용량을 확인한다.

## 22-3. 게시글 음성 첨부

상태: **서버 구현·로컬 검증 진행.** 음성 업로드·정리 큐·게시글 생성 시 첨부 연결·상세 음성 메타데이터·재생 URL API와 작성자·관리자 게시글 삭제 시 정리 상태 전환을 구현했다. 실제 AWS 파일 전송·재생·삭제 검증은 아직 남아 있다. 아래 전체 API·DB 계약이 운영 검증까지 완료되었다는 뜻은 아니다. Flutter 작업 순서는 앱 저장소 `CLAUDE.md`의 `게시글 음성 첨부`를 참고한다.

### 1차 범위와 저장 방식

- 기존 제목·본문이 있는 게시글에 음성 한 개를 선택적으로 첨부한다. 모바일에서 녹음한 AAC-LC `.m4a`, 최대 60초·2MiB로 시작한다. 음성 없는 글과 기존 프로필 이미지 업로드는 그대로 동작해야 한다.
- 기존 S3 클라이언트는 재사용하되 별도의 음성 업로드 경로를 만든다. 첫 버전은 짧은 파일이므로 인증된 NestJS API에서 크기와 업로드 빈도를 제한해 받은 뒤 비공개 S3 경로에 저장한다. 멀티파트 직접 업로드, 스트리밍 변환, 음성 인식은 후속 범위다.
- 첨부 레코드에는 `id`, `ownerId`, 서버가 만든 고유 `objectKey`, 실제 `durationMs`·`sizeBytes`, 연결할 `postId`, 상태·만료 시각을 둔다. 게시글당 한 개라는 제약은 DB에서도 보장한다. 임시 서명 URL이나 음성 바이트를 게시글에 저장하지 않는다.

### API 제안

| 호출 | 역할 |
| --- | --- |
| `POST /upload/post-audio` | 로그인 필요. 실제 파일 형식·코덱·길이·크기를 검증하고 저장한 뒤 `audioAttachmentId`, `durationMs` 반환 |
| `POST /posts` | 기존 요청에 `audioAttachmentId`를 선택적으로 받음. 현재 사용자 소유이고 아직 연결되지 않은 유효한 첨부만 게시글과 연결 |
| `GET /posts/:id` | 상세에 `audio: { durationMs }` 제공하며 연결된 음성이 없으면 null. 목록·검색·공용 캐시에 재생 URL을 넣지 않음 |
| `GET /posts/:id/audio/playback` | 재생 시 상세와 같은 선택적 인증·차단 필터 적용 후 만료가 짧은 서명 GET URL 반환. 응답은 `Cache-Control: private, no-store` |

- 파일 이름·확장자·클라이언트가 주장하는 MIME/길이만 믿지 않는다. 실제 파일을 파싱해 음성 트랙·코덱·길이를 확인하고, 손상된 파일이나 제한을 초과한 파일을 거절한다. 외부 미디어 검사 프로세스를 도입하면 실행 시간과 자원 제한도 둔다.
- `POST /posts`에서 게시글 저장과 첨부 소비는 DB 트랜잭션으로 묶고, 두 요청이 같은 첨부를 동시에 소비하지 못하게 한다. S3 쓰기와 AI 요약 같은 외부 호출은 이 트랜잭션에 넣지 않는다. 등록 응답이 유실된 뒤 같은 요청을 보내도 글이 중복 생성되지 않도록, 첨부 글 등록의 재시도 키와 응답 재사용 계약을 정한다.
- 재생 URL은 서버가 접근 가능한 게시글에 연결된 파일에 대해서만 발급한다. 게시글 상세와 동일하게 무효 토큰은 `401`, 차단·삭제 등으로 조회할 수 없거나 재생할 음성이 없는 경우는 `404`로 처리한다. URL은 로그에 기록하지 않는다. 이미 발급된 URL은 만료 전에 사용될 수 있으므로 차단이 기존 URL을 즉시 회수한다고 가정하지 않는다. [S3 서명 URL 공식 문서](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)
- 업로드 성공 후 게시글 등록에 실패하면 유효한 같은 첨부 ID로 다시 시도할 수 있게 한다. 연결되지 않은 만료 파일과 글 삭제로 분리된 파일은 재시도 가능한 정리 작업이 삭제한다. 작성자·관리자 삭제 경로 모두에서 정리할 객체 키를 잃지 않도록 하고, 정리 작업이 가져간 첨부는 다시 연결할 수 없게 한다. S3 저장과 DB 상태 변경 중 한쪽만 성공한 경우도 정리 대상이다.

### 구현·검증 순서

1. `src/upload/`에 음성 검증·저장·첨부 발급을 추가하고, 격리 테스트 DB에 첨부 엔티티와 마이그레이션을 적용한다. 기존 이미지 경로와 응답은 유지한다.
2. `src/posts/`에서 선택적 첨부 연결과 상세 메타데이터를 구현한다. 기존 텍스트 글 생성, 소유권, 만료 첨부, 중복 연결 경합, 응답 유실 후 재시도를 검증한다.
3. 상세 조회 정책을 재사용해 재생 URL을 발급한다. 정상 사용자, 차단 사용자, 삭제 글, 무효 토큰, URL 만료 후 재발급을 검증한다.
4. 업로드 후 작성 취소·게시 실패, 작성자·관리자 삭제, S3 삭제 일시 실패를 검증한다. 자동 테스트는 가짜 스토리지로 실행하고 실제 전송·재생은 개발용 비공개 저장소에서 별도로 확인한다.

### 현재 구현과 검증 범위

- `POST /posts`는 선택적인 UUID v4 `audioAttachmentId`를 받는다. 생략은 허용하고 null·빈 문자열·다른 형식은 거절한다. 앱이 ownerId·postId·첨부 상태를 지정하지 않는다.
- 게시글 저장과 첨부 연결은 같은 트랜잭션의 manager를 사용한다. 내 첨부 행을 잠근 뒤 READY·미연결·미만료·검증 메타데이터 조건으로 ATTACHED 전환을 수행한다. 연결 실패 시 게시글 INSERT도 롤백한다. AI·캐시·알림 처리는 커밋 후 실행한다.
- 동일 첨부 ID와 현재 저장된 제목·본문(앞뒤 공백 제거)이 일치하는 재요청은 기존 게시글을 반환하고 AI·알림을 다시 실행하지 않는다. 다른 내용이면 409다. 음성 없는 글의 일반 멱등 키나 원본 응답 스냅샷 보관을 구현한 것은 아니다.
- 커밋 후 프로세스 중단에 따른 요약 PENDING·알림 누락과 기존 알림 큐 추가 실패의 보완은 남아 있다. 현재 재요청 분기만으로 외부 작업 전달이 보장되지 않으며 outbox/재처리 설계와 구분한다.
- 상세 Controller는 `findDetail()`을 사용한다. 기존 게시글 조회·차단 검사를 먼저 통과한 뒤 ATTACHED 음성을 조회하고 길이만 응답한다. 음성이 없으면 null, 연결 음성의 길이가 누락됐으면 500이다. 이미 연결된 음성에는 업로드 연결 기한 `expiresAt`을 다시 적용하지 않는다. 응답은 `private, no-store`이며 내부 객체 키·소유자·URL은 노출하지 않는다. 음성을 조회하지 않은 기존 작성·수정 응답은 audio 필드를 생략한다.
- `GET /posts/:id/audio/playback`은 기존 게시글 권한 검사 후 ATTACHED 첨부의 DB 키만 서명한다. 앱이 객체 키를 지정하지 않는다. 미연결 음성은 404, 무효 인증은 401, 검증 정보 누락은 500, 서명 실패는 내부 오류를 숨긴 503이다. 응답은 `url`·`expiresAt`만 포함하고 `private, no-store`를 유지한다.
- 음성 재생 URL은 `POST_AUDIO_LIMITS.playbackUrlTtlSeconds`의 60초를 사용하며 프로필 이미지 URL 설정과 분리한다. 서명 시각을 초 단위로 맞춰 예정 만료 시각을 UTC ISO 8601로 반환한다. GetObject 서명에 `audio/mp4`와 `private, no-store` 응답 헤더를 포함한다. 자격 증명 만료·폐기로 더 일찍 무효화될 수 있고, 이미 발급한 URL을 차단 설정만으로 즉시 회수하지는 못한다.
- 서명은 파일 존재·실제 AWS 권한을 확인하는 요청이 아니다. URL에는 S3 객체 경로와 서명 정보가 포함된다. DB·공용 캐시에 URL을 저장하지 않으며, 앱 연동 시 Dio 응답 로그·플레이어 오류 로그·분석 이벤트에서도 전체 서명 URL을 마스킹/제외하는 검증이 필요하다. 외부 변경 작업이 비활성화되어도 읽기용 서명은 유지한다.
- 작성자·관리자 게시글 삭제는 게시글 행을 잠근 뒤 같은 트랜잭션의 manager로 연결 음성을 DELETING·미연결 상태로 전환하고 게시글을 삭제한다. 객체 키는 보존하고 DB 시각으로 정리 기한을 갱신하며 재시도 정보를 초기화한다. 음성이 없는 글도 삭제할 수 있다. 작성자 본인 검사와 관리자 Guard는 유지한다.
- 게시글 삭제 SQL이 실패하면 음성 상태도 롤백한다. 실제 S3 삭제는 이 트랜잭션에서 실행하지 않고 정리 Worker가 수행한다. 저장소 삭제 실패 시 원장·키·재시도 시간을 보존하며 성공 후에만 원장을 제거한다. 목록 캐시 무효화는 커밋 후 처리이므로 캐시 오류가 이미 커밋한 DB 삭제를 되돌리지는 않는다. 성공 응답 보완과 캐시 재처리 정책은 별도 과제다.
- [요청 검증 테스트](src/posts/dto/create-dto.spec.ts)와 [첨부 연결 PostgreSQL 통합 테스트](test/integration/post-audio-attach.integration-spec.ts)를 사용한다. 통합 테스트는 고정된 로컬 테스트 DB의 실행별 임시 스키마와 실제 마이그레이션을 사용하며 AI·알림·캐시는 가짜로 교체한다. 개발·운영 DB와 실제 AWS에는 연결하지 않는다.
- 2026-11-27 검증: 단위·모의 HTTP 테스트 606개 통과, 선택형 실제 미디어 검사 3개 제외. 통합 테스트 전체 245개 통과(첨부 연결 17개 포함). 첨부 소유권·상태·만료·메타데이터·롤백·8개 동시 요청·서로 다른 내용 경합·커밋 후 AI 실행을 확인했다. TypeScript·관련 변경 코드 ESLint·diff 검사 통과. 실제 S3 파일 전송·재생 검증은 별도다.
- 2026-11-27 상세 조회 후속 검증: 단위·모의 HTTP 테스트 613개 통과(선택형 미디어 3개 제외), 통합 테스트 전체 255개 통과. 상세 HTTP 10개 추가로 익명·인증 조회, ATTACHED 상태, 차단·삭제 404와 첨부 조회 생략, 길이 누락 500, 캐시·목록·검색 경계와 내부 경로 비노출을 확인했다. TypeScript·관련 변경 코드 ESLint·diff 검사 통과. 실제 S3·FCM·AI는 호출하지 않았다.
- 2026-11-29 재생 URL 검증: 단위·모의 HTTP 테스트 632개 통과(선택형 미디어 3개 제외), 통합 테스트 전체 267개 통과. 기존 [게시글 통합 테스트](test/integration/posts.integration-spec.ts)에 재생 HTTP 12개를 추가했다. 가짜 자격 증명으로 실제 SDK의 로컬 서명을 사용하고 AWS 전송은 차단했다. 60초 서명·초 단위 예정 만료·예정 만료 후 재발급·권한/차단·상태·캐시 금지·503 전달을 검증했다. TypeScript·관련 코드 ESLint·diff 검사 통과. 실제 S3의 파일 접근·만료 거절·Range 재생·운영 IAM 검증은 하지 않았다.
- 2026-11-30 삭제 경로 검증: 단위·모의 HTTP 테스트 644개 통과(선택형 미디어 3개 제외), 격리 PostgreSQL·Redis 통합 테스트 전체 287개 통과. [첨부 연결·삭제 통합 테스트](test/integration/post-audio-attach.integration-spec.ts)는 37개이며 작성자·관리자 삭제, 음성 없는 글, 권한 거절, 동시 삭제, 실제 SQL 실패에 따른 롤백, 커밋 후 캐시 실패와 정리 재시도를 포함한다. S3는 가짜 저장소로 대체하고 실제 AWS·FCM·AI 호출은 하지 않았다. TypeScript·관련 코드 ESLint·diff 검사 통과.

## 23. AWS 연동 EC2 + Docker

백업 정책·복원·운영 데이터 변경은 [AWS 백업·복원 운영 절차](docs/aws-backup-restore.md)를 먼저 확인한다. 이 절의 배포 설정만으로 백업이 준비되는 것은 아니다. 격리 복원과 Worker·외부 발송·음성 정리 차단 수단을 검증하기 전에는 복원 DB에 일반 서버를 바로 연결하지 않는다.

- 1. Dockerfile 작성 (로컬)
     node_modules 전체를 이미지에 담지 않고 빌드 결과물(dist)만 최종 이미지에 포함시켜서 이미지 크기를 크게 줄인다. + .dockerignore생성하여 불필요 파일 제거

- 2. .env.production 작성
     JWT 랜덤 시크릿 생성 방법 (터미널에서): node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" 이 명령어를 두 번 실행해서 JWT_SECRET과 JWT_REFRESH_SECRET에 각각 사용

- 3. AWS RDS 생성 (Database)
     AWS 콘솔 → RDS → 데이터베이스 생성 클릭 후 아래대로 설정

     생성 방식 - 전체 구성

     엔진 - PostgreSQL 버전: PostgreSQL 18.x (최신 18 선택)

     템플릿 - 샌드 박스(단일 AZ DB 인스턴스) 개발/테스트이므로 비용 절감을 위해

     설정 - DB 인스턴스 식별자: loop-db-prod
     마스터 사용자 이름: loop
     마스터 암호: .env.production의 DB_PASSWORD와 동일하게

     인스턴스 유형 - db.t4g.micro

     스토리지 - 20 GiB (기본값 유지)
     스토리지 자동 조정: 체크 해제 (비용 예측을 위해)

     연결 (중요) - 퍼블릭 액세스: 아니요 ← EC2에서만 접근, 외부 노출 차단
     VPC: 기본 VPC
     가용 영역: 기본값

     데이터베이스 이름 (추가 구성 펼치기) - 초기 데이터베이스 이름: loop_db

     생성 완료 후 엔드포인트 주소를 복사해서 .env.production의 DB_HOST에 붙여넣기
     ex) 예시: loop-db-prod.xxxxxx.ap-northeast-2.rds.amazonaws.com

- 4.  EC2 생성 (AWS 가상 서버)
      AWS 콘솔 검색창에 EC2 검색 → 인스턴스 시작 클릭

           이름 - loop-server

           AMI (운영체제) - Ubuntu Server 26.04 LTS (64비트 x86)
           [Docker, Node.js 등 설치 명령어가 인터넷에 Ubuntu 기준으로 가장 많음]

           인스턴스 유형 - t3.micro

           키 페어 (중요)
           새 키 페어 생성 클릭
           이름: loop-key
           유형: RSA
           형식: .pem
           → 생성 버튼 → .pem 파일 자동 다운로드

           네트워크 설정 → 보안 그룹 편집
           규칙 1 (기본): SSH, 포트 22, 내 IP (SSH 접속)
           규칙 2 추가: HTTP, 포트 80, 0.0.0.0/0 (Nginx HTTP)
           규칙 3 추가: HTTPS, 포트 443, 0.0.0.0/0 (Nginx HTTPS)
           규칙 4 선택: 사용자 지정 TCP, 포트 3000, 내 IP (초기 NestJS 직접 테스트용)

           실무에서는 3000번 포트를 0.0.0.0/0으로 열지 않는다.
           외부 요청은 80/443으로 받고, Nginx가 내부의 NestJS 3000번 포트로 전달한다.

           스토리지
           8 GiB (기본값 유지)

- 5. RDS 보안 그룹에 EC2 접근 허용 (EC2 → RDS 5432 포트 통신을 허용)

     EC2 보안 그룹 ID 확인
     EC2 콘솔 → 만든 loop-server 인스턴스 클릭 → 하단 보안 탭 → 보안 그룹 클릭 → 상단에 있는 보안 그룹 ID 복사

     RDS 보안 그룹에 규칙 추가

     RDS 콘솔 → loop-db-prod 클릭 → 연결 & 보안 탭 → VPC 보안 그룹 클릭 → 인바운드 규칙 탭 → 인바운드 규칙 편집 클릭

     규칙 추가
     유형 - PostgreSQL
     프로토콜 - TCP
     포트 - 5432
     소스 유형 - 사용자 지정
     소스 - 위에서 복사한 EC2 보안 그룹 ID
     설명 - EC2에서 RDS 접근

- 6. EC2 SSH 접속 후 Docker 설치 (로컬이랑 EC2 환경이 완전히 동일하게 보장)

     .pem 파일 권한 설정 (최초 1회)
     chmod 400 ~/Downloads/loop-key.pem

     EC2 접속
     ssh -i ~/Downloads/loop-key.pem ubuntu@<EC2 퍼블릭 IP>
     접속 후 Are you sure you want to continue connecting? 나오면 yes 입력

     Docker 설치 (EC2 안에서 실행)
     sudo apt update && sudo apt upgrade -y

     sudo apt install -y ca-certificates curl gnupg

     curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /usr/share/keyrings/docker-archive-keyring.gpg

     echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/docker-archive-keyring.gpg] https://download.docker.com/linux/ubuntu $(lsb_release -cs) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

     sudo apt update && sudo apt install -y docker-ce docker-ce-cli containerd.io

     sudo usermod -aG docker ubuntu

     접속 재시작 (권한 적용)
     exit

     다시 접속: ssh -i ~/Downloads/loop-key.pem ubuntu@<EC2 퍼블릭 IP>

     Docker 설치 확인: docker --version (Docker version 2x.x.x 나오면 성공이니 exit)

     재접속 후 권한 확인: docker ps (permission denied 없이 빈 목록이 나오면 성공)

- 7.  코드 EC2에 올리고 컨테이너 실행 [로컬 맥 터미널에서 실행 (EC2 접속 끊고 나온 상태)]
      [실무에선 TypeORM Migration으로 테이블 변경 코드로 관리해야한다]

      .env.production을 EC2로 전송
      scp -i ~/Downloads/loop-key.pem /Volumes/T7/loop_server/.env.production ubuntu@3.39.xxx.xxx:~/.env.production

      코드를 EC2로 전송
      scp -i ~/Downloads/loop-key.pem -r /Volumes/T7/loop_server ubuntu@3.39.xxx.xxx:~/loop_server

      EC2 다시 접속
      ssh -i ~/Downloads/loop-key.pem ubuntu@3.39.xxx.xxx

      .env.production을 프로젝트 폴더로 이동
      mv ~/.env.production ~/loop_server/.env.production

      프로젝트 폴더로 이동
      cd ~/loop_server

      Docker 이미지 빌드
      docker build -t loop-server .

      컨테이너 실행
      docker run -d \
      --name loop-server \
      --env-file .env.production \
      -p 3000:3000 \
      --restart always \
      loop-server

      컨테이너 상태 확인 - docker ps

      서버 로그 확인 - docker logs loop-server
      [AWS CloudWatch 또는 Datadog / Sentry / Grafana]

      RDS 테이블 확인 방법 (EC2 터미널에서 직접 접속)
      sudo apt install -y postgresql-client
      psql -h <RDS 엔드포인트> -U loop -d loop*db
      \dt -- 테이블 목록 확인
      SELECT * FROM users;
      SELECT \_ FROM posts;
      \q -- 종료

### 23-1. 운영 API 도메인 연결: `https://api.<도메인>`

Flutter 앱에서 운영 서버를 호출할 때는 EC2 IP를 직접 넣는 것보다 도메인을 사용한다.

```env
API_URL=https://api.<내도메인>
```

예시:

```env
API_URL=https://api.loop-example.com
```

최종 구조:

```txt
Flutter 앱
→ https://api.<내도메인>
→ EC2 Nginx 443
→ Docker NestJS 127.0.0.1:3000
→ RDS / S3 / Redis
```

#### 1. Elastic IP 연결

EC2 퍼블릭 IP는 인스턴스를 중지/시작하면 바뀔 수 있으므로 운영에서는 Elastic IP를 연결한다.

```txt
AWS 콘솔
→ EC2
→ 탄력적 IP
→ 탄력적 IP 주소 할당
→ 작업
→ 탄력적 IP 주소 연결
→ loop-server EC2 선택
```

#### 2. DNS A 레코드 생성

도메인 관리 서비스(Route 53, Cloudflare, Gabia 등)에서 API 서브도메인을 EC2 Elastic IP로 연결한다.

```txt
Type: A
Name: api
Value: <EC2 Elastic IP>
TTL: Auto 또는 300
```

예시:

```txt
api.loop-example.com → 3.39.xxx.xxx
```

#### 3. EC2 보안 그룹 확인

운영 API 도메인 구조에서는 외부에 80, 443만 공개한다.

```txt
22   SSH    내 IP만 허용
80   HTTP   0.0.0.0/0
443  HTTPS  0.0.0.0/0
3000 NestJS 외부 공개 X
```

3000번은 Nginx가 EC2 내부에서만 접근하게 만드는 것이 안전하다.

#### 4. EC2에 Nginx 설치

EC2 접속 후 실행:

```bash
sudo apt update
sudo apt install nginx -y
sudo systemctl enable nginx
sudo systemctl start nginx
```

Nginx 역할:

```txt
https://api.<내도메인> 요청 수신
→ http://127.0.0.1:3000 NestJS 서버로 전달
```

#### 5. NestJS Docker 컨테이너를 내부 포트로 실행

Nginx를 앞에 둘 때는 3000번을 외부 전체에 열지 않고 EC2 내부에서만 접근 가능하게 실행한다.

```bash
docker stop loop-server
docker rm loop-server

docker run -d \
--name loop-server \
--env-file .env.production \
-p 127.0.0.1:3000:3000 \
--restart always \
loop-server
```

차이:

```txt
-p 3000:3000
→ 외부에서 http://EC2_IP:3000 직접 접근 가능

-p 127.0.0.1:3000:3000
→ EC2 내부에서만 3000 접근 가능
→ 외부는 Nginx를 통해서만 접근
```

#### 6. Nginx API 프록시 설정

설정 파일 생성:

```bash
sudo nano /etc/nginx/sites-available/loop-api
```

내용:

```nginx
server {
    listen 80;
    server_name api.<내도메인>;

    location / {
        proxy_pass http://127.0.0.1:3000;

        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /socket.io/ {
        proxy_pass http://127.0.0.1:3000;

        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

설정 활성화:

```bash
sudo ln -s /etc/nginx/sites-available/loop-api /etc/nginx/sites-enabled/loop-api
sudo nginx -t
sudo systemctl reload nginx
```

확인:

```bash
curl http://api.<내도메인>
```

#### 7. HTTPS 인증서 적용

Let's Encrypt 인증서를 사용하면 무료로 HTTPS를 적용할 수 있다.

```bash
sudo apt install certbot python3-certbot-nginx -y
sudo certbot --nginx -d api.<내도메인>
```

성공 후 확인:

```bash
curl https://api.<내도메인>
```

인증서 자동 갱신 확인:

```bash
sudo certbot renew --dry-run
```

#### 8. NestJS CORS 운영 도메인 설정

관리자 웹 또는 웹뷰가 API를 호출한다면 운영 도메인을 CORS에 추가한다.

`.env.production`

```env
ADMIN_WEB_ORIGIN=https://admin.<내도메인>
APP_WEB_ORIGIN=https://app.<내도메인>
```

앱은 네이티브 HTTP 요청이라 일반적으로 브라우저 CORS의 직접 대상은 아니지만,
Next.js 관리자 웹이나 웹뷰/웹 환경에서는 CORS 설정이 필요하다.

#### 9. Flutter 운영 API_URL 변경

Flutter 앱의 운영 환경 `.env`에 API 도메인을 넣는다.

```env
API_URL=https://api.<내도메인>
```

로컬/운영 구분:

```env
# Android emulator
API_URL=http://10.0.2.2:3000

# iOS simulator
API_URL=http://localhost:3000

# production
API_URL=https://api.<내도메인>
```

앱 요청 흐름:

```txt
DioNetwork
→ API_URL + /auth/login
→ https://api.<내도메인>/auth/login
→ Nginx
→ NestJS Docker
```

#### 10. 운영 확인 체크리스트

```bash
docker ps
docker logs loop-server
sudo nginx -t
sudo systemctl status nginx
curl https://api.<내도메인>
curl https://api.<내도메인>/api-docs-json
```

체크 포인트:

```txt
1. DNS가 EC2 Elastic IP를 바라보는지
2. EC2 보안 그룹에서 80/443이 열려 있는지
3. Docker 컨테이너가 127.0.0.1:3000으로 실행 중인지
4. Nginx가 127.0.0.1:3000으로 프록시하는지
5. HTTPS 인증서가 정상 발급됐는지
6. Flutter API_URL이 https://api.<내도메인>인지
7. 로그인/토큰 재발급/이미지 업로드/웹소켓이 운영 주소에서 동작하는지
```

### 23-2. 백업·복원과 운영 전환

상태: 문서 정리. AWS 백업 활성화·복원 실행·운영 전환은 별도 단계다.

상세 절차와 진행표는 [백업·복원 운영 문서](docs/aws-backup-restore.md)를 기준으로 한다.

1. RPO(허용 데이터 유실 시간)·RTO(목표 복구 시간), 담당자·예산·보관 기간을 정한다.
2. RDS 자동 백업·S3 Versioning/백업·필요한 EC2/EBS 백업·Redis 큐 영속성과 독립 백업을 구성한다. Docker 볼륨만으로 백업 완료라고 판단하지 않는다.
3. 새 환경에 복원하고 DB 스키마·마이그레이션 이력·파일 참조·쿠폰 발급·삭제 요청을 대사한다. 개발·테스트 migration 명령을 운영에 재사용하지 않는다.
4. 캐시는 재생성하고 큐는 선별 재처리한다. 실제 FCM·AI 호출과 음성 파일 정리는 검증 중 차단한다.
5. 승인 후 구 서버 쓰기 차단 → 새 연결·트래픽 전환 → 제한된 쓰기 → Worker 단계적 재개 순서로 진행한다. 새 DB에 쓰기가 생긴 뒤 단순히 옛 DB로 되돌리지 않는다.
6. 격리 환경에서 복원 훈련을 수행하고 RPO·RTO·누락·비용·임시 리소스 정리 결과를 기록한다.

## 24. 소셜 로그인(kakao) (이메일 로그인 → 이메일로 사용자를 찾음 → user.id로 JWT 발급 카카오 로그인 → 카카오 ID로 사용자를 찾음 → user.id로 JWT 발급)

- 1. openssl rand -hex 64 명령어로 Access, Refresh Token 저장

- 2. auth.service.ts 수정

- 3. social_accounts 엔티티 설계

- 4. SocialAccount Repository 등록

- 5. 카카오 로그인 요청 DTO 생성

- 6. 카카오 앱 ID 환경변수 설정 및 로그인 활성화(카카오 Developers 콘솔)

- 7. KakaoAuthService 생성 후 카카오 로그인 구현

## 24-1. 소셜 로그인(google)

- 1. google-auth-library 설치
- 2. .env에 GOOGLE_CLIENT_ID 추가
- 3. SocialProvider에 GOOGLE 추가
- 4. GoogleLoginDto 생성
- 5. GoogleAuthService 생성
- 6. AuthService.googleLogin() 추가
- 7. AuthController에 POST /auth/google 추가
- 8. AuthModule에 GoogleAuthService 등록
- 9. Swagger/build 확인

## 25. FCM (알림)

- 1. firebase-admin 설치
- 2. Firebase Admin 초기화 서비스 만들기
- 3. FCM 토큰 저장 엔티티 만들기
- 4. FCM 토큰 등록/삭제 API 만들기
- 5. 푸시 발송 서비스 만들기
- 6. 나중에 이벤트 발생 시 발송 연결

## 26. FCM 고도화 (Redis)

[게시글 작성 시 FCM 푸시 발송을 Redis Queue 기반 백그라운드 작업으로 분리]

- 1. Redis Docker 설정
- 2. BullMQ/Nest 패키지 설치
- 3. QueueModule 생성
- 4. NotificationQueueService 생성
- 5. NotificationProcessor 생성
- 6. PostsService에서 직접 FCM 호출 제거하고 queue add로 변경
- 7. Worker가 FCM 발송 처리

## 27. 알림 목록 + 읽음 처리 + 읽지 않은 개수

- 1. Notification 엔티티 만들기
- 2. NotificationsModule에 Notification 엔티티 등록
- 3. NotificationResponseDto 만들기
- 4. NotificationsService에 알림 로직 추가
- 5. NotificationsController에 알림 API 추가

## 28. 댓글 기능 추가

- 1. Comment Entity 만들기
- 2. CommentsModule / Service / Controller 생성
- 3. CommentsModule에 TypeOrmModule 등록
- 4. PostsModule / UsersModule 관계 확인
- 5. CreateCommentDto 만들기
- 6. CommentResponseDto 만들기
- 7. 댓글 작성 API 만들기
- 8. 댓글 목록 조회 API 만들기
- 9. 댓글 삭제 API 만들기
- 10. 댓글 목록 cursor pagination 적용
- 11. 댓글 작성 시 게시글 작성자에게 알림 연결
- 12. Swagger 테스트
- 13. Flutter 상세 페이지에 댓글 UI 연결

## 29. 게시글 작성 시 OpenAI API로 AI 자동 요약 기능

- 1. OpenAI API Key 발급
- 2. 서버 .env에 OPENAI_API_KEY, AI_MODEL 추가
- 3. OpenAI 패키지 설치
- 4. AiModule 생성
- 5. OpenAiService 생성
- 6. 게시글 요약 프롬프트 작성
- 7. posts 테이블에 summary 관련 컬럼 추가
- 8. 게시글 작성 후 AI 요약 생성
- 9. 실패 처리
- 10. 앱에서 summary 표시

## 30. CI (GitHub에 push/PR 할 때 서버 코드가 자동으로 설치·빌드·테스트되는지 확인)

[CI]

- 1. workflow 폴더 만들기
- 2. server-ci.yml 만들기
- 3. lint / lint:fix 분리
- 4. 로컬에서 CI 명령어 테스트

---

[CD]

- 1. EC2에 프로젝트 clone

/home/ubuntu/loop_server

- 2. EC2에 .env.production 생성

- 3. EC2에서 최초 수동 실행 확인

npm ci
npm run build
pm2 start dist/main.js --name loop-server
pm2 save

- 4. GitHub Secrets 등록

EC2_HOST
EC2_USER
EC2_SSH_KEY
EC2_PROJECT_PATH

- 5. server-cd.yml 생성

.github/workflows/server-cd.yml

- 6. main 브랜치 push 시 실행되도록 설정

- 7. CD 실행 명령어 작성

cd $EC2_PROJECT_PATH
git pull origin main
npm ci
npm run build
pm2 restart loop-server

- 8. main 브랜치에 push

- 9. GitHub Actions 탭에서 Server CD 성공 확인

- 10. EC2에서 배포 상태 확인

pm2 list
pm2 logs loop-server

## 31. API 보안 점검

- 1. 관리자 권한 구조 만들기
- 2. AdminGuard 생성
- 3. JWT에 role을 포함
- 4. 전체 푸시 API 보호
- 5. UsersController 보안 정리
- 6. Refresh token role 갱신 정책
- 7. 관리자 API 테스트

## 32. 채팅 기능

[채팅방 생성 API]

- 1. ChatModule 생성
- 2. ChatRoomEntity 생성
- 3. ChatRoomParticipant Entity 생성
- 4. ChatMessage Entity 생성
- 5. ChatModule에 Entity 등록
- 6. CreateDirectChatRoomDto 생성
- 7. ChatRoomResponseDto 생성
- 8. ChatRoomsService 생성
- 9. ChatRoomsController 생성

[채팅방 목록 조회 API]

- 1. ChatRoomsService에 목록 조회 메서드 추가
- 2. ChatRoomsController에 목록 조회 API 추가

[채팅 메시지 목록 조회 API]

- 1. 메시지 조회 Query DTO 만들기
- 2. ChatMessageResponseDto 생성
- 3. ChatMessagesService 생성
- 4. Controller에 메시지 목록 조회 API를 추가
- 5. ChatGateway 생성

[WebSocket]

- 1. WebSocket으로 보낼 메시지 DTO (SendChatMessageDto)
- 2. ChatMessagesService.createMessage() 추가
- 3. WebSocket 패키지 설치
- 4. ChatGateway 생성
- 5. Gateway에 연결 인증 추가
- 6. chat:join 참여자 권한 검증

[WebSocket 실무 적용 시 수정/점검할 부분]

- 1. 로컬 주소를 운영 주소로 변경
     - 로컬: `ws://localhost:3000` 또는 `http://localhost:3000`
     - 운영: `wss://api.example.com`
     - Flutter 앱의 socket 연결 URL을 운영 API 도메인으로 변경

- 2. WebSocket CORS 설정 제한
     - 현재 개발 중에는 `origin: '*'` 사용 가능
     - 운영에서는 허용할 앱/웹 도메인만 명시

```ts
@WebSocketGateway({
  cors: {
    origin: ['https://admin.example.com', 'https://app.example.com'],
  },
})
```

- 3. Nginx 또는 로드밸런서에서 WebSocket Upgrade 설정
     - EC2 + Nginx 배포 시 `/socket.io/` 요청을 NestJS 서버로 프록시
     - `Upgrade`, `Connection` 헤더가 있어야 WebSocket 연결 유지 가능

```nginx
location /socket.io/ {
  proxy_pass http://localhost:3000/socket.io/;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
}
```

- 4. 연결 시 JWT 인증 유지
     - Flutter에서 socket 연결 시 `auth.token`으로 accessToken 전달
     - 서버 `ChatGateway.handleConnection()`에서 토큰 검증
     - 성공 시 `client.data.userId` 저장
     - 실패 시 `client.disconnect(true)`

```dart
IO.io(
  'wss://api.example.com',
  IO.OptionBuilder()
      .setTransports(['websocket'])
      .setAuth({'token': accessToken})
      .build(),
);
```

- 5. `chat:join`에서도 참여자 권한 검증
     - 현재 메시지 전송은 `createMessage()`에서 참여자 검증
     - 운영에서는 room 입장도 검증 필요
     - 참여자가 아닌 유저가 임의 roomId로 입장하지 못하게 막아야 함

```txt
chat:join
→ userId 확인
→ roomId 참여자인지 검사
→ 맞으면 client.join()
→ 아니면 WsException
```

- 6. 서버 여러 대 운영 시 Redis Adapter 적용
     - 서버 1대: socket room이 서버 메모리에만 있어도 동작
     - 서버 2대 이상: Redis Adapter 필요
     - 이유: A 유저는 서버1, B 유저는 서버2에 붙으면 기본 emit만으로 전달 안 될 수 있음

```txt
Nest 서버 1
Nest 서버 2
    ↓
Redis Pub/Sub
```

- 7. Access Token 만료 처리
     - WebSocket은 한 번 연결되면 오래 유지됨
     - 운영에서는 토큰 만료 정책 필요
     - 기본 방식:
       1. 연결 시 accessToken 검증
       2. 만료되면 연결 실패
       3. 앱에서 refresh 후 socket 재연결

- 8. 오프라인 유저 FCM 처리
     - 상대가 socket room에 접속 중이면 WebSocket으로 즉시 전달
     - 상대가 오프라인이면 FCM 푸시 발송
     - 메시지는 항상 DB에 먼저 저장

```txt
chat:send
→ DB 저장
→ 온라인 유저에게 WebSocket emit
→ 오프라인 유저에게 FCM 발송
```

- 9. 운영 로그/모니터링 추가
     - 연결 성공/실패
     - room join
     - 메시지 전송 실패
     - 인증 실패
     - 추후 Sentry 또는 OpenTelemetry와 연결 가능

- 10. 운영 전 테스트 순서
      1. 로컬 socket.io-client 테스트
      2. Flutter 앱에서 로컬 WebSocket 연결
      3. 서버 배포 후 `wss://` 연결 확인
      4. Nginx/ALB WebSocket 연결 유지 확인
      5. 앱 백그라운드/재접속 확인
      6. 토큰 만료 후 refresh + 재연결 확인
      7. 오프라인 유저 FCM 확인

## 33. SSE

- 1. SSE 모듈/컨트롤러 생성
- 2. SSE로 내려줄 응답 DTO 만들기
- 3. 서버 상태 데이터를 만드는 Service 만들기
- 4. @Sse() 컨트롤러 만들기

## 대용량 데이터 처리 및 동시 요청 성능 개선

### 실서비스 운영 학습 — 현재 진행 방향

- [실서비스 운영 로드맵](docs/production-operations-roadmap.md): 관측 기반 → 인기 게시글 부하 → 동시 작성 정합성 → 장애 복구 → 데이터 운영 → 안전한 릴리스.
- 첫 단계는 Node 실행 환경 정렬 준비다. 확인 시 로컬 Node 20 / CI 24 / Docker 20으로 달라, Node 24 LTS 호환성을 먼저 맞춘 후 HTTP 지표를 수집한다.
- 메트릭 수집 → Prometheus → Grafana로 시작하고, 필요 시 DB·큐 관찰과 OpenTelemetry 추적으로 확장한다.
- 현재는 문서 계획 단계이며, 소스 코드·패키지·Docker 설정은 변경하지 않았다.

### 트래픽 집중 시 병목 검증 계획

- 상세 절차: [게시글 목록 단계별 부하 테스트](docs/posts-load-test.md)
- 목적: 현재 데이터와 서버 설정에서 동시 연결을 늘려 정상 응답 처리량, 지연, 오류가 어떻게 변하는지 확인한다.
- 현재 단계: 문서 계획 작성. 이번 작업에서 부하 테스트 실행, 데이터 생성, 요청 제한 변경은 하지 않았다.
- 선행 확인: 전역 `ThrottlerGuard`가 60초당 100회로 설정되어 있으므로, 현재 상태에서 고부하 요청을 보내면 429 응답을 성능으로 오해할 수 있다. 요청 제한 검증과 테스트 전용 환경의 처리 성능 측정을 분리한다.
- 진행 순서: 대상·환경 확인 → 단일 요청 검증 → 제한 정책 분리 → 단계별 부하 측정 → 자원·DB 관찰 → 병목 가설 검증 → 같은 조건으로 개선 전후 비교.

### 기존 구현·학습 순서

- 1. 대량 seed 데이터 만들기
- 2. 게시글 목록 조회 성능 확인
- 3. 커서 페이지네이션 점검/개선
- 4. DB 인덱스 추가
- 5. 검색 API 성능 개선
     1. 검색 Query DTO 만들기
     2. PostsController에 검색 API 추가
     3. PostsService에 기본 검색 로직 추가
     4. 검색 결과도 cursor pagination 적용
     5. 검색 API 동작 확인
     6. 검색 성능 측정
     7. PostgreSQL pg_trgm extension 추가
     8. title/content 검색용 GIN index 추가
     9. 검색 성능 재측정
- 6. 동시 요청 테스트 (npx autocannon -c 100 -d 30 "http://127.0.0.1:3000/posts?limit=20")
     -c 100
     → 동시에 100개 연결

     -d 30
     → 30초 동안 테스트

     /posts?limit=20
     → 게시글 목록 API 테스트

     [서버 응답 속도와 처리량이 어느 정도인지 확인]

- 7. Redis 캐시 적용
     1. ioredis 확인
     2. CacheModule 생성
     3. CacheService 생성
     4. AppModule에 CacheModule 등록
     5. build 확인
- 8. BullMQ로 무거운 작업 분리 (서버가 어떤 무거운 일을 바로 처리하지 않고, Redis에 “나중에 처리할 일”로 넣어두는 구조)
     1. NotificationQueue job 이름 추가
     2. NotificationQueueService에 cleanup job 등록 메서드 추가
     3. NotificationsService에 오래된 읽은 알림 삭제 로직 추가
     4. NotificationProcessor에서 cleanup job 처리
     5. 테스트용/관리자용 API 추가
     6. Swagger에서 job 등록 확인
- 9. DB connection pool 조정
- 10. API rate limit 적용
      1. @nestjs/throttler 설치
      2. AppModule에 ThrottlerModule 등록
      3. 전역 ThrottlerGuard 등록
      4. 기본 제한값 설정
      5. 특정 API별 제한값 커스텀
      6. 로그인/검색 API 제한 강화
      7. 테스트로 429 응답 확인
      8. 운영 환경 주의사항 정리
