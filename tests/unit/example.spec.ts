import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import SplashView from '@/views/SplashView.vue';

const replaceMock = vi.fn().mockResolvedValue(undefined);

vi.mock('vue-router', () => ({
  useRouter: () => ({
    replace: replaceMock,
  }),
}));

describe('SplashView.vue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    replaceMock.mockClear();
  });

  test('renders splash art and redirects to /library after timeout', async () => {
    const wrapper = mount(SplashView, {
      global: {
        stubs: {
          'ion-page': { template: '<div class="ion-page"><slot /></div>' },
          'ion-content': { template: '<div class="ion-content"><slot /></div>' },
        },
      },
    });

    const img = wrapper.find('img.splash__art');
    expect(img.exists()).toBe(true);
    expect(img.attributes('alt')).toContain('LACE PLAYER');
    expect(replaceMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2200);
    expect(replaceMock).toHaveBeenCalledWith('/library');
    vi.useRealTimers();
  });
});
