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

   공개 가능한 이미지에 CDN을 적용할 때도 S3 공개 접근은 차단한다. S3 REST origin과 CloudFront OAC(Origin Access Control)를 사용하고, 버킷 정책은 해당 배포의 필요한 이미지 경로만 허용한다. OAC는 S3 원본을 보호하는 설정이며 앱 사용자의 열람 권한을 검사하지 않는다. 권한이 필요한 음성 첨부는 공개 CDN 경로에 포함하지 않고 [음성 첨부 재생 API](#22-3-게시글-음성-첨부)의 서명 URL을 유지한다. [CloudFront OAC 공식 문서](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html)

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
- 기존 조회 URL을 전환할 때는 스테이징에서 CloudFront 조회 성공과 S3 비서명 직접 조회 차단을 모두 확인한 뒤 운영에 적용한다.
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

**상태: 배포 준비 및 운영 절차.** 현재 저장소에는 멀티스테이지 [Dockerfile](Dockerfile), Node 버전 고정, [서버 CI](.github/workflows/server-ci.yml), 음성 첨부 API가 있다. AWS 배포, 운영 마이그레이션, CD, IaC, 전용 헬스 체크와 실제 AWS 음성 재생 검증은 완료되지 않았다.

- 배포·운영 데이터 변경 전에 [AWS 백업·복원 운영 절차](docs/aws-backup-restore.md)를 먼저 확인한다.
- 대상 AWS 계정·리전·환경, 변경 범위, 비용 한도, 승인자, 중단·복구 기준을 먼저 기록한다. 실습용 버킷이나 DB라고 가정하고 작업하지 않는다.
- **Loop의 시작 구성:** 스테이징부터 EC2 + Docker Compose + Nginx HTTPS, 비공개 RDS PostgreSQL·S3·Redis/Valkey. 단일 EC2는 비용을 줄인 시작점이며 고가용성 또는 무중단을 보장하지 않는다.
- **같게 유지할 것:** 스테이징에서 검증한 애플리케이션 이미지 digest, CPU 아키텍처, 실행 모드, 호환되는 DB·큐 버전 및 배포 계약. **분리할 것:** 계정 또는 환경별 리소스·시크릿·데이터·도메인·Firebase 프로젝트. 운영 DB와 FCM 토큰을 스테이징에 복사하지 않는다.

```text
배포: GitHub Actions → ECR(이미지 digest) → 스테이징 검증 → 운영 승인 → 같은 이미지 배포
API:  Flutter → HTTPS(Nginx) → NestJS → 비공개 RDS / Redis·BullMQ / S3
재생: Flutter → NestJS(짧은 서명 URL 발급) → Flutter가 S3로 직접 GET
```

### 1단계. 배포용 이미지와 코드 준비

아래 항목은 **운영 연결 전 통과 조건**이며, 문서 예제를 복사한다고 적용되지 않는다.

| 확인 항목 | 현재 코드와 해야 할 일 | 통과 기준 |
| --- | --- | --- |
| 실행 이미지 | [.nvmrc](.nvmrc)와 [Dockerfile](Dockerfile)의 검증된 Node LTS를 맞춘다. 최신 메이저를 무조건 채택하지 않는다. 최종 실행 이미지에 `ffprobe`를 설치하고, 비루트 사용자로 음성 검사에 필요한 임시 디렉터리에만 쓰게 한다. | 대상 아키텍처의 최종 이미지에서 `ffprobe -version`이 성공하고, 정상 AAC-LC 파일과 손상·초과 파일을 올바르게 처리한다. |
| 빌드 비밀정보 | [.dockerignore](.dockerignore)의 `.env*` 제외에 더해 Firebase 서비스 계정 JSON·개인 키·로컬 자격증명 경로를 제외한다. `.gitignore`와 Docker 제외 규칙은 다르다. 현재 Git에서 `.env.staging`·루트 `.env`가 자동 제외되지 않으므로 실비밀을 만들거나 커밋하기 전에 규칙을 점검한다. | 깨끗한 CI 체크아웃에서 빌드하고, 빌드 컨텍스트·이미지·로그에 비밀 값이 없다. 작업 폴더 전체를 EC2에 복사하지 않는다. |
| DB 스키마와 계정 | [현재 DB 설정](src/config/database.config.ts)은 일반 운영에서 인증서 검증을 끄며 자동 마이그레이션도 하지 않는다. RDS CA 검증을 일반 운영에도 적용하고, **빈 DB 초기 스키마와 운영용 DataSource·마이그레이션 실행 경로**를 만든다. 확장 설치와 DDL은 별도 마이그레이션 계정에서 수행하고 앱 계정에 DDL·마스터 권한을 주지 않는다. 애플리케이션 시작 시 확장 자동 설치에 의존하지 않는다. | 빈 DB와 이전 릴리스 스키마에서 같은 운영 경로를 검증한다. `DB_SYNC=false`를 유지한다. `migration:dev:*`, `migration:test:*`, 테스트용 users/posts 마이그레이션으로 운영 DB를 만들지 않는다. |
| S3·시크릿 | [S3 클라이언트](src/upload/services/upload/upload.service.ts)는 정적 자격증명 쌍을 직접 전달한다. 운영에서는 이를 제거해 SDK 기본 자격증명 체인과 EC2 인스턴스 역할을 사용하도록 구현한다. 권한은 대상 버킷과 필요한 경로·동작으로 제한한다. | JWT·DB·Firebase 비밀은 런타임에만 주입하고, 컨테이너 안에서 **의도한 환경 역할**로 S3 쓰기·서명·정리가 동작한다. |
| Redis·큐 | [BullMQ](src/app.module.ts)와 [캐시](src/cache/cache.service.ts)는 현재 host/port만 설정한다. TLS·인증을 요구하는 관리형 Redis/Valkey에 연결하려면 두 클라이언트 모두 대응해야 한다. | 캐시 조회와 큐 등록·소비가 모두 정상이다. 운영 큐의 영속성·재시도·메모리 정책을 확인하며, 캐시 제거가 큐 데이터를 지우지 않게 한다. |
| 상태 확인·종료 | 현재 `GET /`는 [Hello World](src/app.service.ts) 응답일 뿐이다. `/livez`(프로세스)와 `/readyz`(제한 시간 안에 필요한 DB·Redis 사용 가능)를 추가하고, 종료 신호 처리·신규 요청 차단·Worker 및 장기 연결 정리를 마련한다. | 의존성 장애가 준비 상태에 반영되고 종료 시 작업이 무조건 잘리지 않는다. S3 업로드·푸시·AI 호출은 헬스 체크마다 실행하지 않고 별도 스모크 테스트로 확인한다. |

비밀정보 제외와 런타임 변경을 **먼저 완료한 뒤**, AWS에 연결하지 않는 이미지 점검부터 한다. 아래는 x86_64 EC2를 선택한 경우이며, arm64를 선택했다면 플랫폼도 맞춘다.

```bash
docker build --platform linux/amd64 -t loop-server:smoke .
docker run --rm --network none --entrypoint ffprobe loop-server:smoke -version
```

이 명령은 실행 파일 확인에 한정된다. 실제 미디어 검증 테스트와 스테이징 API 요청을 따로 실행한다. 현재 Docker 이미지와 AWS 리소스가 위 조건을 만족한다고 가정하지 않는다. [Node 지원 일정](https://nodejs.org/en/about/previous-releases) · [Docker 빌드 컨텍스트](https://docs.docker.com/build/concepts/context/#dockerignore-files) · [AWS SDK 자격증명](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html) · [RDS TLS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/PostgreSQL.Concepts.General.SSL.html)

### 2단계. AWS 스테이징 리소스 준비

1. **네트워크와 접속:** 환경 전용 VPC/보안 그룹을 정한다. EC2 앞의 HTTPS 진입점만 앱에 열고, RDS·Redis는 공개하지 않는다. DB/Redis 보안 그룹의 소스는 필요한 앱/Worker 보안 그룹으로 제한한다. AWS Systems Manager(SSM)로 운영자 접속과 배포 명령을 처리할 수 있게 하고, 장기 SSH 키를 CI에 저장하거나 공개 SSH를 기본값으로 두지 않는다.
2. **데이터 서비스:** 비공개 RDS PostgreSQL·비공개 S3·환경 전용 Redis/Valkey를 준비한다. S3 Block Public Access를 유지한다. 예산상 EC2 내부 Redis를 쓰는 실습 구성은 개발 Compose를 복제하지 않고 내부 네트워크와 별도 볼륨·큐 영속 정책을 명시한다. 이 경우 관리형 Redis의 TLS·장애조치까지 검증했다고 보지 않는다. 운영과 동일한 장애 조건이 필요하면 양쪽에 같은 유형을 사용한다.
3. **시크릿과 역할:** 배포 역할, 앱 실행 역할, DB 마이그레이션 계정을 분리한다. AWS Secrets Manager 등에서 JWT 키·DB 비밀번호·Firebase 키를 런타임에 읽는다. 현재 FCM 코드는 `FIREBASE_SERVICE_ACCOUNT_PATH`의 파일을 읽으므로 컨테이너에서 비루트 사용자가 읽을 수 있는 전용 파일로 주입한다. 이미지·Git·로그에 넣지 않는다. Flutter는 환경별 Firebase 설정을 사용한다. API 도메인만 바꿔서는 Firebase 프로젝트가 바뀌지 않는다.
4. **실행 모드:** 스테이징도 `NODE_ENV=production`, `DB_SYNC=false`, `LOAD_TEST_MODE=false`, `RESTORE_MODE=false`를 적용한다. `WORKERS_ENABLED`와 `EXTERNAL_EFFECTS_ENABLED`는 명시한다. 실제 음성 업로드·등록에는 외부 작업 허용이 필요하고 실제 정리 검증에는 Worker가 필요하므로 **격리된 DB·큐·버킷·Firebase를 확인한 후** 켠다. 전체 외부 작업을 끄면 현재 게시글 등록도 막힌다. 초기 음성 검증에서 AI만 제외할 때는 별도 `AI_SUMMARY_ENABLED=false`를 사용한다.
5. **변경 재현과 비용:** 반복할 인프라는 IaC로 관리한다. Loop는 TypeScript 기반이므로 AWS CDK v2를 후보로 두고 버전을 고정한 뒤 변경 미리보기(`cdk diff`)와 승인 절차를 둔다. 아직 CDK 코드가 존재하지 않는다. 생성 전 EC2·RDS·Redis·공인 IP·스토리지·로그·데이터 전송·백업 비용을 확인하고 AWS Budgets 알림을 설정한다. 일반 예산 알림은 자동 비용 차단이 아니다.

[SSM Run Command](https://docs.aws.amazon.com/systems-manager/latest/userguide/run-command.html) · [RDS 보안 그룹](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.RDSSecurityGroups.html) · [S3 공개 접근 차단](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html) · [ElastiCache TLS](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/in-transit-encryption.html) · [Secrets Manager](https://docs.aws.amazon.com/secretsmanager/latest/userguide/best-practices.html) · [CDK CLI](https://docs.aws.amazon.com/cdk/v2/guide/cli.html) · [AWS Budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html)

### 23-1. 운영 API 도메인 연결: `https://api.<도메인>`

1. **EC2 런타임:** 지원되는 OS에 [Docker Engine·Compose 공식 설치 절차](https://docs.docker.com/engine/install/ubuntu/)를 사용한다. 앱 서버는 배포 이미지로 실행하고 EC2에서 `git pull`·`npm install`·PM2 빌드를 하지 않는다. 개발 [Compose](docker-compose.yml)는 DB·Redis·pgAdmin 포트를 공개하는 로컬 도구이므로 재사용하지 않는다. 환경별 배포 Compose 파일과 설정은 별도로 준비한다.
2. **도메인과 프록시:** EC2가 직접 요청을 받는 구성에서는 환경별 고정 IP(Elastic IP)를 연결하고, DNS A 레코드 `staging-api.<도메인>`과 `api.<도메인>`을 각각 해당 IP로 지정한다. ACME 클라이언트 등으로 인증서를 발급·갱신하고 Nginx가 인증서로 TLS를 종료하게 한다. HTTP는 HTTPS로 리다이렉트한다. 인증서 갱신 검증과 만료 경보를 운영 항목으로 둔다. 컨테이너 포트는 호스트의 **`127.0.0.1:3000:3000`**에만 게시하고 3000 인바운드를 열지 않는다. EC2 내부에서 Nginx가 `http://127.0.0.1:3000`으로 전달한다.
3. **요청별 프록시 설정:** `/upload/post-audio`, `/upload/profile-image`는 2 MiB 파일과 multipart 헤더를 합친 크기를 허용하도록 경로별 `client_max_body_size`를 설정한다(예: `3m`). NestJS의 2 MiB 제한은 유지한다. 기본값 `1m`를 그대로 쓰면 업로드가 먼저 `413`으로 거절될 수 있다. `/socket.io/`의 Upgrade, 관리자 SSE의 버퍼링·유휴 타임아웃을 실제 연결로 확인한다.
4. **프록시 신뢰·공개 범위:** Express가 승인된 프록시 경로만 신뢰하도록 설정하고, 실제 사용자 IP별 스로틀링이 작동하는지 서로 다른 클라이언트에서 확인한다. 전달받은 헤더를 무조건 신뢰하지 않는다. Swagger와 운영 지표는 내부/접근 제어 뒤에서만 제공한다. 현재 [NestJS CORS](src/main.ts)는 `ADMIN_WEB_ORIGIN`만 읽는다. 브라우저에서 별도 앱 웹 도메인을 직접 호출할 때만 허용 목록을 구현하며, `APP_WEB_ORIGIN`만 추가해도 동작한다고 가정하지 않는다. 관리자 Next.js 서버가 NestJS를 직접 호출하는 요청과 브라우저 요청은 구분한다.
5. **앱 빌드:** Flutter의 `API_URL`에는 환경별 HTTPS 주소만 넣는다. 운영 빌드는 localhost·에뮬레이터 주소·HTTP 폴백을 거절하도록 보완한다. 모바일 번들에 AWS 키·JWT 시크릿·Firebase 서비스 계정 파일을 넣지 않는다.

| 앱 실행 환경 | `API_URL` 예시 |
| --- | --- |
| 로컬 Android 에뮬레이터 | `http://10.0.2.2:3000` |
| AWS 스테이징 | `https://staging-api.example.com` |
| AWS 운영 | `https://api.example.com` |

[EC2 Elastic IP](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/elastic-ip-addresses-eip.html) · [Docker 포트 게시](https://docs.docker.com/engine/network/port-publishing/) · [Nginx 본문 크기 제한](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size) · [Express 프록시 신뢰](https://expressjs.com/en/guide/behind-proxies/)

### 3단계. 변경 검증·운영 승인·동일 이미지 배포

현재 워크플로는 [server-ci.yml](.github/workflows/server-ci.yml)의 **의존성 설치·lint·빌드·테스트**까지다. 다음 순서는 CD 도입 계획이며, 아직 `main`에 push하면 AWS가 바뀌는 것은 아니다.

1. **PR → 통과한 커밋으로 이미지 1회 생성:** 기존 CI에 격리 PostgreSQL·Redis 통합 테스트, 최종 이미지의 ffprobe 검사, 마이그레이션 검증을 추가한다. 검증한 커밋을 깨끗한 빌드 컨텍스트로 ECR에 올린다. 커밋 SHA 태그를 덮어쓰지 않게 하고, 배포 대상은 태그가 아닌 `sha256:...` digest로 기록한다.
2. **공급망 검증:** 커밋과 이미지 digest를 대조하고 이미지 취약점 스캔이 끝난 뒤 정책에 따라 차단·예외 승인한다. 기본 ECR 스캔의 OS 검사와 앱 의존성 검사 범위를 구분한다. 필요하면 SBOM(의존성 목록)과 빌드 출처 증명도 digest에 연결하고, **생성만 하지 않고 배포 전에 검증**한다. GitHub 플랜·저장소 가시성 제약을 확인한다.
3. **배포 인증:** GitHub Actions는 AWS OIDC로 단기 자격증명을 받도록 하고, IAM 신뢰 정책에서 대상 저장소·브랜치 또는 보호된 environment와 대상 역할을 제한한다. environment 사용 시 배포 브랜치 제한도 설정한다. 앱 실행 역할은 ECR에서 이미지를 가져오고 자기가 쓸 리소스만 접근한다. EC2 배포는 승인된 SSM 문서·대상으로 제한한다.
4. **스테이징 반영:** 운영과 같은 방식으로 스키마를 먼저 검증하고, 단일 작업에서 마이그레이션을 적용한 뒤 대상 digest의 앱을 시작한다. 앱 기동마다 DDL을 반복하지 않는다. 이전 앱과 새 스키마가 공존해야 하므로 컬럼 추가·전환·제거를 분리하고, 호환되지 않는 변경은 별도 배포 창과 복구 절차를 정한다.
5. **운영 승인 후 같은 digest 반영:** 스테이징 스모크 결과, 이미지·스키마 식별자, 백업 상태, 롤백할 이미지, 담당자를 확인한다. GitHub Environments의 승인·배포 브랜치 제한을 지원 범위에서 사용한다. 리뷰어 기능을 쓸 수 없는 저장소는 승인 기록을 남긴 수동 배포를 유지한다. 운영 배포와 마이그레이션은 중복 실행하지 않도록 직렬화한다. 운영에서 소스를 다시 빌드하지 않는다. ECR 보존 정책은 직전 정상 이미지와 복구 훈련에 필요한 이미지가 삭제되지 않도록 정한다.

[GitHub OIDC](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws) · [GitHub Environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) · [ECR 태그 불변성](https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-tag-mutability.html) · [ECR 이미지 스캔](https://docs.aws.amazon.com/AmazonECR/latest/userguide/image-scanning.html) · [빌드 출처 증명](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations)

### 4단계. 배포 결과 확인과 중단 기준

| 확인 | 통과 기준 |
| --- | --- |
| 인프라 | DNS·인증서·컨테이너 digest·준비 상태 확인. 퍼블릭에서 NestJS·DB·Redis 관리 포트에 직접 접속할 수 없다. |
| 기본 API | 스테이징 전용 계정에서 로그인·토큰 갱신·텍스트 글·프로필 이미지·댓글·웹소켓·관리자 SSE를 확인한다. HTTP `GET /` 하나를 성공 기준으로 쓰지 않는다. |
| 음성 | 새 테스트 글에서 업로드 → 첨부 ID로 글 등록 → 상세 길이 표시 → 버튼으로 재생 → 일시정지/이어듣기 → 만료된 URL로 새 요청 거절 및 새 URL 발급 → 글 삭제·Worker 정리까지 확인한다. 실제 기기에서 검증하고, 서명 URL·토큰·파일 원문을 로그에 남기지 않는다. 이미 시작한 전송까지 만료 시점에 강제 중단된다고 가정하지 않는다. |
| 운영 관측 | 배포 전에 CloudWatch 등으로 릴리스 식별자, 5xx/429, 응답 지연, RDS 연결 수, Redis 메모리·큐 대기/실패, 음성 업로드·정리 실패를 본다. 로그 보존 기간과 경보 경로를 정하고, 필요한 경우 OpenTelemetry로 API·DB·큐의 요청 추적을 추가한다. |

준비 상태 API와 스테이징 도메인을 **구현한 뒤** 외부에서 다음과 같이 확인한다. `example.com`은 실제 스테이징 도메인으로 교체한다. TLS 검증을 건너뛰지 않으며, 이 조회만으로 기능 검증을 끝내지 않는다.

```bash
curl --fail --silent --show-error --max-time 5 https://staging-api.example.com/readyz
```

스테이징에서 실패하면 운영에 배포하지 않는다. 운영 반영 후 준비 상태·오류율·큐 적체가 합의한 기준을 넘으면 추가 배포를 멈추고 이전 정상 digest로 복귀한다. **이미지 롤백은 DB 복구와 별개다.** 이전 이미지가 현재 스키마를 사용할 수 있는지 먼저 확인하고, 새 쓰기가 발생한 DB를 다운 마이그레이션이나 스냅샷으로 자동 되돌리지 않는다.

### 23-2. 백업·복원과 운영 전환

RDS 자동 백업/PITR·S3 Versioning 및 별도 백업·Redis 큐 영속성·복원 훈련은 [AWS 백업·복원 운영 절차](docs/aws-backup-restore.md)를 기준으로 한다. 이미지 재배포로 해결할 장애와 데이터 복원이 필요한 장애를 구분한다. 별도 복원 대상에서 Worker·외부 발송·음성 정리를 차단하고 데이터와 파일을 대사한 뒤 승인된 순서로 재개한다. 이미 배포됐거나 백업을 실제로 검증했다고 표시하지 않는다.

### 확장 단계. ECS/Fargate로 넘어가는 조건

단일 EC2 재시작으로 인한 중단이 허용되지 않거나, 측정 결과 여러 인스턴스가 필요하면 **ECS/Fargate + ALB/ACM**을 검토한다. ECR digest·스테이징 검증·운영 승인은 유지하고, API 태스크와 Worker를 분리할 진입점(현재 없음), 작업 종료·재시도·중복 부작용, WebSocket 노드 간 이벤트 공유 및 SSE 재연결을 먼저 검증한다. 운영 DB·큐 상태와 비용을 고려해 여러 AZ에 API 태스크를 배치하고, 처음에는 **롤링 배포 + 실패 감지·롤백**으로 시작한다. 트래픽을 나눠 검증해야 할 때만 ECS의 blue/green을 검토한다. [ECS 롤링 배포 실패 감지](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/deployment-circuit-breaker.html) · [ECS blue/green](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/deployment-type-blue-green.html)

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

**현재 CI:** [`server-ci.yml`](.github/workflows/server-ci.yml)는 `main`·`develop` 대상 PR과 push에서 [`.nvmrc`](.nvmrc)의 Node로 `npm ci → npm run lint → npm run build → npm test -- --runInBand`를 실행한다. 통과는 코드 검사 결과이며 AWS 배포, 실제 서비스 준비 상태, 데이터 복원을 검증했다는 뜻이 아니다.

**CD 도입 순서:** [23장 배포 절차](#23-aws-연동-ec2--docker)를 기준으로 진행한다.

1. PR CI에 격리 DB·Redis 통합 테스트와 최종 컨테이너 검증을 추가한다. 기본 권한은 읽기로 제한한다. PR 작업에서 운영 시크릿과 배포 권한을 쓰지 않는다.
2. 보호 브랜치에서 승인된 커밋을 한 번 빌드해 ECR에 올린다. 빌드·배포 역할은 분리하고, AWS OIDC를 쓰는 작업에만 `id-token: write`를 허용한다.
3. 스테이징에 이미지 digest를 지정해 배포하고 마이그레이션·헬스 체크·스모크 결과를 기록한다.
4. 운영 승인을 받은 뒤 같은 digest를 반영한다. 배포 기록과 이전 정상 이미지를 보관해 실패 시 되돌릴 수 있게 한다.

외부 GitHub Actions는 지원되는 버전을 검토하고, 배포 워크플로에서는 검토한 전체 커밋 SHA로 고정한다. 관리 중인 Actions 업데이트는 검토 가능한 PR로 받는다. [GitHub Actions 보안 가이드](https://docs.github.com/en/actions/reference/security/secure-use)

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

## 배포·CI/CD 완료 후 서버 성능 개선 계획

**상태: 후속 작업 계획.** 지금은 [AWS 배포·릴리스 절차](#23-aws-연동-ec2--docker)와 [CI/CD](#30-ci-github에-pushpr-할-때-서버-코드가-자동으로-설치빌드테스트되는지-확인)를 먼저 진행한다. 이번에는 인덱스를 만들거나 개발·운영 DB를 바꾸지 않는다. 위의 기존 학습 기록은 현재 환경에 설정이 적용되어 있다는 증거로 사용하지 않는다.

### 시작 조건

- 운영용 초기 스키마를 빈 DB에서 검증하고, 마이그레이션을 NestJS 실행과 분리한다. 준비 상태 API와 오류·지연 로그 등 배포 판정에 필요한 기본 관측은 이 계획으로 미루지 않는다.
- CI에서 테스트와 이미지 빌드가 통과하고, ECR에 올린 후보 이미지의 digest로 스테이징에 배포한다. 기본 API와 음성 업로드·재생 스모크 테스트, 직전 정상 이미지로의 롤백을 검증한다. 운영에는 승인 후 같은 digest를 반영하고, 배포 결과를 확인한다. 워크플로 파일만 만든 상태는 완료가 아니다.
- 배포가 안정된 뒤, **실제 사용자·운영 DB와 분리된 성능 테스트 환경**을 사용한다. 가짜 계정·게시글·댓글 데이터를 사용하고, 실제 FCM·AI·운영 S3에 요청이 나가지 않게 한다. 외부 작업을 끄면 현재 글쓰기도 거절되므로, 쓰기 실험은 외부 의존성을 대체한 테스트 구성 또는 승인된 격리 리소스에서 별도로 검증한다. 운영·공용 스테이징에서 요청 제한을 해제하지 않는다.

### 진행 순서: 기준선 → 병목 한 가지 개선 → 재검증

1. **기준선 측정.** [게시글 목록 부하 테스트](docs/posts-load-test.md)로 현재 확인 절차를 재사용한다. 먼저 게시글 목록·검색·인기 글 상세와 댓글을 따로 측정하고, 이후 [실서비스 성능 테스트 계획](docs/realistic-load-testing.md)에 따라 여러 계정의 읽기·쓰기를 섞는다. 실험마다 이미지 digest, 데이터 건수·분포, 요청 비율·속도, 캐시의 예열 여부와 워밍업 시간을 기록한다.
2. **느려진 위치 확인.** API별 성공 요청 처리량과 p95·p99, `429`·`5xx`·타임아웃을 분리한다. 같은 시간의 NestJS CPU·메모리·이벤트 루프 지연, DB 연결 대기·느린 쿼리, Redis 적중률·메모리, BullMQ 대기·실패를 함께 본다. 현재 자동 수집되지 않는 지표는 먼저 계측한다. 단일 URL의 최대 Req/s를 운영 수용 인원으로 환산하지 않는다.
3. **한 번에 한 가지 변경.** 아래 후보에서 병목 근거가 있는 항목만 선택한다. 같은 데이터·요청·캐시 조건으로 여러 번 반복하고, 개선 목표와 글쓰기·오류율·자원 사용의 허용 범위는 비교 전에 정한다. 성능이 좋아져도 차단 결과, 커서 중복·누락, 동시 요청의 정합성이 깨지면 적용하지 않는다.
4. **배포 파이프라인으로 반영.** 채택한 변경은 코드나 별도 마이그레이션으로 버전 관리한다. 스테이징에서 재검증한 뒤 승인된 절차로 운영에 반영하고, 사전에 정한 지표가 악화되면 중단한다. 앱 이미지 롤백과 DB 인덱스·스키마 처리 절차는 구분한다.

### 성능 개선 후보

| 후보 | 검토할 신호 | 적용 여부를 판단할 기준 |
| --- | --- | --- |
| **게시글 제목·본문 GIN 인덱스** | 검색 SQL이 게시글을 많이 읽고 응답 지연이 높다. | 아래 검색 실험에서 응답 지연과 읽는 블록 수가 줄고, 글쓰기 비용·인덱스 크기를 감당할 수 있다. |
| 목록·상세·댓글 쿼리 및 인덱스 | 동일 API의 느린 쿼리나 불필요한 관계 조회가 반복된다. | 실행 계획과 요청당 쿼리 수가 개선되고, 최신순 커서·차단 필터 결과가 바뀌지 않는다. |
| PostgreSQL 연결 풀 | 쿼리 실행보다 DB 연결 대기가 길고, 인스턴스별 연결 수가 예산에 가깝다. | API·Worker 전체 최대 연결과 장애 시 여유를 계산한 뒤 조정한다. 타임아웃만 늦추거나 pool 크기를 무조건 올리지 않는다. |
| Redis 캐시 경계와 동시 갱신 | 인기 목록 캐시 만료 직후 DB 조회가 한꺼번에 몰린다. | TTL 분산이나 한 번만 재계산하는 방식의 효과를 비교한다. 수정·삭제 반영과 사용자별 차단 데이터의 격리를 유지한다. |
| BullMQ Worker 동시성·재시도 | 큐에서 가장 오래 기다리는 작업의 대기 시간이 늘고 실패가 누적된다. | Worker 동시성·백오프를 조정한 뒤 큐 지연이 줄고 API 지연이나 DB 연결 대기가 악화되지 않는다. 중복 알림·음성 삭제도 확인한다. |
| NestJS 병목과 서버 확장 | 이벤트 루프 지연·CPU·메모리 문제가 요청량과 함께 증가한다. | 동기 작업·과도한 로그·외부 호출 대기를 먼저 구분한다. 단일 인스턴스 병목이 재현되고 확장이 유효할 때만 API/Worker 분리나 ECS 확장을 검토한다. |

### 첫 후보: 게시글 검색 GIN 인덱스 검증

- **현재 확인된 범위:** [검색 서비스](src/posts/services/posts/posts.service.ts)는 `title ILIKE '%…%' OR content ILIKE '%…%'` 조건을 사용한다. 확인한 로컬 개발 DB에는 `pg_trgm`이 설치됐지만 `posts`에는 ID 기본 키, 작성자, 최신순 인덱스만 있었고 제목·본문용 GIN 인덱스는 없었다. 기존 인덱스는 유지하고, 새 GIN은 운영 초기 스키마의 필수 조건으로 두지 않는다.
- **실험:** 격리된 DB에서 제목·본문 각각의 `gin_trgm_ops` 인덱스 후보를 비교한다. 대표 데이터에서 인덱스 없음·제목만·본문만·둘 다를 필요한 범위에서 시험한다. 흔한 검색어, 드문 검색어, 짧은 검색어와 한글 검색어를 섞고, 첫 페이지·다음 페이지와 차단 필터 결과가 같은지 확인한다. [PostgreSQL `pg_trgm`](https://www.postgresql.org/docs/16/pgtrgm.html#PGTRGM-INDEX)
- **측정:** 격리 DB의 읽기 쿼리에 `EXPLAIN (ANALYZE, BUFFERS)`를 사용해 스캔 방식·실제 읽은 블록·실행 시간을 비교한다. 같은 조건에서 검색 API 지연과 정상 처리량, 게시글 생성·수정 지연, 인덱스 용량도 기록한다. 인덱스가 실행 계획에 나타났다는 사실만으로 채택하지 않는다. [PostgreSQL 실행 계획](https://www.postgresql.org/docs/16/using-explain.html)
- **반영:** 측정으로 효과가 확인된 인덱스만 별도 마이그레이션으로 검토한다. 데이터가 있는 운영 테이블은 생성 중 쓰기 영향과 I/O를 확인하고, `CREATE INDEX CONCURRENTLY`를 택하면 트랜잭션 안에서 실행할 수 없으므로 마이그레이션 설정과 실패 시 재처리 방식을 별도로 검증한다. [PostgreSQL 인덱스 생성](https://www.postgresql.org/docs/16/sql-createindex.html#SQL-CREATEINDEX-CONCURRENTLY)

**다시 시작할 때:** 배포·CI/CD 완료 기록과 직전 정상 이미지 digest부터 확인한다. 그다음 **성능 테스트 환경·가짜 데이터 준비 → 변경 전 기준선 기록**부터 시작한다. GIN 인덱스를 먼저 만드는 것이 첫 작업은 아니다.
