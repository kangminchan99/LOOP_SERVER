export const POST_AUDIO_LIMITS = {
  // 최대 녹음 길이: 60초
  maxDurationMs: 60_000,

  // 최대 파일 크기: 2MiB
  maxSizeBytes: 2 * 1024 * 1024,

  // 게시글에 연결하지 않은 업로드의 유효기간: 우선 30분
  pendingTtlMs: 30 * 60 * 1000,

  // 파일 검사 프로세스의 최대 실행 시간: 5초
  probeTimeoutMs: 5_000,
} as const;
