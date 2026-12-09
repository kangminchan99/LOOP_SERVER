# Server Architecture

## 기능별 설계 확인

- AWS 배포·백업·복원·운영 마이그레이션·Redis 교체·S3 삭제 정책 작업을 시작하기 전에 [백업·복원 운영 절차](docs/aws-backup-restore.md)를 먼저 확인한다. 배포·릴리스 순서는 [서버 배포 절차](server.md#23-aws-연동-ec2--docker)를 따른다. 현재 코드와 향후 통제를 구분하고, 대상 계정·환경·승인 범위를 확인한다. 문서 작성은 인프라 적용·복원 검증 완료를 뜻하지 않는다. 원본을 보존하고 격리 복원, Worker·외부 발송·음성 정리 차단, 데이터 대사 후 전환 순서를 따른다. 실행 권한이 없거나 안전한 차단 수단이 없으면 먼저 보고하고 운영 변경을 진행하지 않는다.
- 사용자 차단·해제 작업은 [설계·페이지네이션·캐시·검증 계획](docs/user-blocking.md)을 먼저 확인한다. 현재 문서 단계이며 코드 구현 완료를 뜻하지 않는다. 공개 조회의 선택적 인증, SQL 필터 후 LIMIT, 공용 캐시 분리, 채팅·알림·앱 캐시 경계를 함께 다룬다.
- 게시글 음성 첨부 작업은 [서버 설계와 검증 순서](server.md#22-3-게시글-음성-첨부)를 먼저 확인한다. 기존 프로필 이미지 업로드를 유지하고, 첨부 소유권·게시글 조회 권한·S3 객체 정리를 별도로 검증한다.

## 기술 스택

| 레이어            | 기술                         | 비고                        |
| ----------------- | ---------------------------- | --------------------------- |
| 앱                | Flutter + Riverpod           | 클라이언트                  |
| 백엔드 프레임워크 | NestJS (TypeScript)          | REST API                    |
| ORM               | TypeORM                      | DB 연동                     |
| 데이터베이스      | PostgreSQL                   | 로컬: Docker, 운영: AWS RDS |
| 파일 저장         | AWS S3                       | 이미지, 첨부파일            |
| 인증              | JWT (Access + Refresh Token) | NestJS Guards               |
| 서버 호스팅       | AWS EC2 or ECS (Docker)      | NestJS 배포                 |
| 컨테이너          | Docker + Docker Compose      | 로컬 개발 환경              |

---

## 아키텍처

```
Flutter App
    ↓ HTTPS REST API
NestJS 서버 (EC2 / ECS)
    ├── Auth Module     → JWT 발급/검증
    ├── User Module     → 유저 CRUD
    ├── Board Module    → 게시판 CRUD
    └── Upload Module   → S3 파일 업로드
         ↓
AWS RDS (PostgreSQL)   ← DB
AWS S3                 ← 파일 스토리지
```

---

## 로컬 개발 환경

### 사전 설치

- [`.nvmrc`에 고정된 Node.js 버전](.nvmrc) (CI·Docker 실행 이미지와 함께 검증)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- [NestJS CLI](https://docs.nestjs.com): `npm i -g @nestjs/cli`

### 1. NestJS 프로젝트 생성

```bash
nest new loop-server
cd loop-server
```

### 2. 필요 패키지 설치

```bash
# DB
npm install @nestjs/typeorm typeorm pg

# 인증
npm install @nestjs/jwt @nestjs/passport passport passport-jwt bcrypt
npm install -D @types/passport-jwt @types/bcrypt

# 환경변수
npm install @nestjs/config

# 파일 업로드 (S3)
npm install @aws-sdk/client-s3 multer @types/multer
```

### 3. Docker Compose로 PostgreSQL 실행

`docker-compose.yml` (loop-server 루트에 생성):

```yaml
version: '3.8'
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_USER: loop
      POSTGRES_PASSWORD: loop1234
      POSTGRES_DB: loop_db
    ports:
      - '5432:5432'
    volumes:
      - postgres_data:/var/lib/postgresql/data

volumes:
  postgres_data:
```

```bash
docker-compose up -d
```

### 4. 환경변수 (dev/prod 분리)

- 로컬은 [`.env.example`](.env.example)의 키를 기준으로 `.env.development`를 작성하고 `npm run start:dev`로 실행한다. 운영 DB·버킷·Firebase 자격증명을 로컬에 복사하지 않는다.
- `npm run build` 후 `npm run start:prod`는 빌드한 서버를 `NODE_ENV=production`으로 실행한다. 그 자체로 AWS에 배포하거나 DB 마이그레이션을 실행하지 않는다.
- AWS 스테이징과 운영은 [배포 절차](server.md#23-aws-연동-ec2--docker)에 따라 런타임에 환경별 설정과 비밀 값을 주입한다. 현재 로컬 S3 설정에 쓰는 정적 키와 향후 EC2 역할 적용을 구분한다. 비밀 값이 든 환경 파일을 Git·Docker 이미지에 포함하지 않는다.

### 5. NestJS 모듈 구조 (클린 아키텍처)

> **계층 규칙**: Controller → Service → Repository → Entity 단방향 의존

```
src/
├── auth/
│   ├── controllers/
│   │   └── auth.controller.ts        ← HTTP 요청/응답만 담당
│   ├── services/
│   │   └── auth.service.ts           ← 비즈니스 로직
│   ├── repositories/
│   │   └── auth.repository.ts        ← DB 접근 전담
│   ├── entities/
│   │   └── refresh-token.entity.ts   ← DB 테이블 정의
│   ├── dto/
│   │   ├── login.dto.ts              ← 요청 데이터 유효성 검증
│   │   └── register.dto.ts
│   ├── strategies/
│   │   ├── jwt.strategy.ts
│   │   └── jwt-refresh.strategy.ts
│   ├── guards/
│   │   └── jwt-auth.guard.ts
│   └── auth.module.ts
├── users/
│   ├── controllers/
│   │   └── users.controller.ts
│   ├── services/
│   │   └── users.service.ts
│   ├── repositories/
│   │   └── users.repository.ts
│   ├── entities/
│   │   └── user.entity.ts
│   ├── dto/
│   │   └── update-user.dto.ts
│   └── users.module.ts
├── board/
│   ├── controllers/
│   │   └── board.controller.ts
│   ├── services/
│   │   └── board.service.ts
│   ├── repositories/
│   │   └── board.repository.ts
│   ├── entities/
│   │   └── post.entity.ts
│   ├── dto/
│   │   ├── create-post.dto.ts
│   │   └── update-post.dto.ts
│   └── board.module.ts
├── upload/
│   ├── controllers/
│   │   └── upload.controller.ts
│   ├── services/
│   │   └── upload.service.ts         ← S3 업로드 로직
│   └── upload.module.ts
├── common/                           ← 전역 공통 모듈
│   ├── filters/
│   │   └── http-exception.filter.ts  ← 에러 응답 포맷 통일
│   ├── interceptors/
│   │   └── response.interceptor.ts   ← 성공 응답 포맷 통일
│   └── decorators/
│       └── current-user.decorator.ts ← @CurrentUser() 커스텀 데코레이터
├── config/
│   └── database.config.ts            ← DB 설정 분리
├── app.module.ts
└── main.ts
```

---

## AWS 운영 환경

[AWS 배포·릴리스 절차](server.md#23-aws-연동-ec2--docker)를 기준으로 한다. Loop는 격리된 EC2 스테이징에서 시작하고, 한 번 빌드한 이미지를 검증·승인한 뒤 같은 digest를 운영에 배포하는 구조를 목표로 한다. 인프라와 배포 자동화는 아직 적용되지 않았다.

운영 데이터에 영향을 주는 작업 전에는 [백업·복원 운영 절차](docs/aws-backup-restore.md)에서 백업 상태·변경 승인·격리 검증을 확인한다. 이미지 롤백과 DB 복원은 별개다.

---

## API 엔드포인트 설계

### Auth

| Method | URL              | 설명                |
| ------ | ---------------- | ------------------- |
| POST   | `/auth/register` | 회원가입            |
| POST   | `/auth/login`    | 로그인 (JWT 발급)   |
| POST   | `/auth/refresh`  | Access Token 재발급 |
| POST   | `/auth/logout`   | 로그아웃            |

### Board

| Method | URL          | 설명                    |
| ------ | ------------ | ----------------------- |
| GET    | `/posts`     | 게시글 목록             |
| GET    | `/posts/:id` | 게시글 상세             |
| POST   | `/posts`     | 게시글 작성 (인증 필요) |
| PATCH  | `/posts/:id` | 게시글 수정             |
| DELETE | `/posts/:id` | 게시글 삭제             |

### Upload

| Method | URL             | 설명             |
| ------ | --------------- | ---------------- |
| POST   | `/upload/image` | S3 이미지 업로드 |

---

## Flutter 연동

```yaml
# pubspec.yaml에 추가
dependencies:
  dio: ^5.7.0 # HTTP 클라이언트
  flutter_secure_storage: ^9.2.2 # JWT 토큰 저장
```

- Dio interceptor로 Access Token 자동 첨부
- 401 응답 시 Refresh Token으로 자동 재발급 처리
- Riverpod Provider로 API 서비스 관리

---

## .gitignore

```gitignore
# 환경변수 (절대 Git에 올리면 안 됨)
.env.development
.env.production

# 빌드 결과물
dist/

# 패키지 (npm install로 재생성 가능)
node_modules/

# 로그
*.log
logs/

# macOS 시스템 파일
.DS_Store

# IDE
.idea/
.vscode/

# TypeScript 캐시
*.tsbuildinfo
```

> `.env.example`은 Git에 올려요 (실제 값 없이 키 이름만 포함)
