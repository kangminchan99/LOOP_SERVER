export const POST_AUDIO_LIMITS = {
  // 최대 녹음 길이: 60초
  maxDurationMs: 60_000,

  // 최대 파일 크기: 2MiB
  maxSizeBytes: 2 * 1024 * 1024,

  // 게시글에 연결하지 않은 업로드의 유효기간: 우선 30분
  pendingTtlMs: 30 * 60 * 1000,

  // 파일 검사 프로세스의 최대 실행 시간: 5초
  probeTimeoutMs: 5_000,

  // 서버 프로세스 하나에서 동시에 실행할 최대 검사 수
  maxConcurrentProbes: 2,

  // S3 작업 제한 시간: 10초
  storageTimeoutMs: 10_000,

  // 검증부터 S3 저장까지 진행 중인 전체 업로드 수 제한
  maxConcurrentUploads: 2,

  // 정리 작업 한 번에 조회할 최대 첨부 수
  cleanupBatchSize: 50,

  // 정리 실패 후 최초 재시도 간격: 5분
  cleanupRetryBaseMs: 5 * 60 * 1000,

  // 재시도 간격 상한: 1시간
  cleanupRetryMaxMs: 60 * 60 * 1000,

  // 음성 재생 URL 유효기간: 60초. AWS 서명에는 초 단위를 사용한다.
  playbackUrlTtlSeconds: 60,
} as const;
