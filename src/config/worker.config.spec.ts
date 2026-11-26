import { ConfigService } from '@nestjs/config';
import { getWorkersEnabled } from './worker.config';

describe('Worker 실행 설정', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['true', true],
    ['false', false],
  ])('WORKERS_ENABLED=%s를 boolean %s로 변환한다', (value, expected) => {
    const config = new ConfigService();
    const get = jest.spyOn(config, 'get').mockReturnValue(value);

    expect(getWorkersEnabled(config)).toBe(expected);
    expect(get).toHaveBeenCalledWith('WORKERS_ENABLED');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it.each<{ value: unknown }>([
    { value: undefined },
    { value: null },
    { value: '' },
    { value: 'TRUE' },
    { value: 'FALSE' },
    { value: ' true' },
    { value: 'false ' },
    { value: 'yes' },
    { value: 'no' },
    { value: '1' },
    { value: '0' },
    { value: true },
    { value: false },
    { value: 1 },
    { value: 0 },
    { value: {} },
    { value: [] },
  ])('누락되거나 잘못된 값 $value는 거절한다', ({ value }) => {
    const config = new ConfigService();
    jest.spyOn(config, 'get').mockReturnValue(value);

    expect(() => getWorkersEnabled(config)).toThrow(
      'WORKERS_ENABLED는 true 또는 false로 설정해야 합니다.',
    );
  });

  it('설정 조회 자체가 실패하면 오류를 숨기지 않는다', () => {
    const config = new ConfigService();
    const failure = new Error('설정 조회 실패');
    jest.spyOn(config, 'get').mockImplementation(() => {
      throw failure;
    });

    expect(() => getWorkersEnabled(config)).toThrow(failure);
  });
});
