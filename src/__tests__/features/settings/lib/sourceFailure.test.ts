import { sourceFailureNotice } from '@/features/settings/lib/sourceFailure';

describe('sourceFailureNotice', () => {
  it('shows one translated line and logs the raw error, never the exception text', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const t = jest.fn((key: string) => `translated:${key}`);
    const notice = sourceFailureNotice(t as never, new Error('permission handler threw'));
    expect(notice).toBe('translated:errorState.defaultTitle');
    expect(notice).not.toMatch(/Error|permission/);
    expect(warn).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('permission'));
    warn.mockRestore();
  });
});
