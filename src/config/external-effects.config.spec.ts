import { ConfigService } from '@nestjs/config';
import { getExternalEffectsEnabled } from './external-effects.config';

describe('외부 부작용 실행 설정', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['true', true],
    ['false', false],
  ])(
    'EXTERNAL_EFFECTS_ENABLED=%s를 boolean %s로 변환한다',
    (value, expected) => {
      const config = new ConfigService();
      const get = jest.spyOn(config, 'get').mockReturnValue(value);

      expect(getExternalEffectsEnabled(config)).toBe(expected);
      expect(get).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
      expect(get).toHaveBeenCalledTimes(1);
    },
  );

  it.each<{ value: unknown }>([
    { value: undefined },
    { value: null },
    { value: '' },
    { value: ' ' },
    { value: '\t\n' },
    { value: 'TRUE' },
    { value: 'FALSE' },
    { value: 'True' },
    { value: 'False' },
    { value: ' true' },
    { value: 'true ' },
    { value: ' false' },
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
    const get = jest.spyOn(config, 'get').mockReturnValue(value);

    expect(() => getExternalEffectsEnabled(config)).toThrow(
      'EXTERNAL_EFFECTS_ENABLED는 true 또는 false로 설정해야 합니다.',
    );
    expect(get).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('설정 조회 자체가 실패하면 오류를 숨기지 않는다', () => {
    const config = new ConfigService();
    const failure = new Error('설정 조회 실패');
    const get = jest.spyOn(config, 'get').mockImplementation(() => {
      throw failure;
    });

    expect(() => getExternalEffectsEnabled(config)).toThrow(failure);
    expect(get).toHaveBeenCalledWith('EXTERNAL_EFFECTS_ENABLED');
    expect(get).toHaveBeenCalledTimes(1);
  });
});
