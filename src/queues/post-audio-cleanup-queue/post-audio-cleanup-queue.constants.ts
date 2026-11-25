// 음성 정리 전용 큐 이름
export const POST_AUDIO_CLEANUP_QUEUE = 'post-audio-cleanup';

// 큐에서 실행할 작업 이름
export const CLEANUP_EXPIRED_POST_AUDIO_JOB = 'cleanup-expired-post-audio';

// 주기 작업을 중복 등록하지 않기 위한 고정 ID
export const POST_AUDIO_CLEANUP_SCHEDULER_ID = 'post-audio-cleanup-scheduler';

// 1분마다 정리 가능한 첨부를 확인한다.
export const POST_AUDIO_CLEANUP_INTERVAL_MS = 60_000;
