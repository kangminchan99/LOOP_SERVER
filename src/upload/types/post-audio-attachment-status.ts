export enum PostAudioAttachmentStatus {
  // 업로드 작업을 시작했지만 아직 완료되지 않음
  UPLOADING = 'UPLOADING',

  // 검증·업로드 완료. 게시글에 연결할 수 있음
  READY = 'READY',

  // 게시글에 연결된 상태
  ATTACHED = 'ATTACHED',

  // 삭제 대상으로 확정됨. 게시글에 다시 연결할 수 없음
  DELETING = 'DELETING',
}
