import { act, render, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStorage, createStorageHelper } from '../../src/storage';
class DataMap {
  name = '';
  age = 0;
  setting: { isLogin: boolean } = { isLogin: false };
}
const namespace = 'test';
function initStorage() {
  const storage = createStorage({
    DataMap,
    namespace,
  });
  storage._store.clearAll();
  return storage;
}
let storage = initStorage();

describe('createStorage', () => {
  beforeEach(() => {
    storage = initStorage();
  });

  it('namespace correct', () => {
    expect(storage.age.key).toBe('test.age');
  });

  describe('without namespace', () => {
    function initNoNsStorage() {
      const s = createStorage({ DataMap });
      s._store.clearAll();
      return s;
    }

    it('key 不带前缀', () => {
      const s = initNoNsStorage();
      expect(s.age.key).toBe('age');
      expect(s.name.key).toBe('name');
    });

    it('读写正常', () => {
      const s = initNoNsStorage();
      expect(s.age.get()).toBe(0);
      s.age.set(42);
      expect(s.age.get()).toBe(42);
      s.age.remove();
      expect(s.age.get()).toBe(0);
    });

    it('空字符串 namespace 等同于不传', () => {
      const s = createStorage({ DataMap, namespace: '' });
      s._store.clearAll();
      expect(s.age.key).toBe('age');
    });
  });

  it('get default value', () => {
    expect(storage.age.get()).toBe(0);
  });

  it('set value', () => {
    storage.age.set(1);
    expect(storage.age.get()).toBe(1);
  });

  it('remove', () => {
    storage.age.set(1);
    expect(storage.age.get()).toBe(1);
    storage.age.remove();
    expect(storage.age.get()).toBe(0);
  });

  it('object integration', () => {
    expect(storage.setting.get()).toEqual({ isLogin: false });

    storage.setting.set({ isLogin: true });
    expect(storage.setting.get()).toEqual({ isLogin: true });

    storage.setting.remove();
    expect(storage.setting.get()).toEqual({ isLogin: false });
  });

  it('string integration', () => {
    expect(storage.name.get()).toBe('');

    storage.name.set('test');
    expect(storage.name.get()).toBe('test');

    storage.name.remove();
    expect(storage.name.get()).toBe('');
  });

  it('number integration', () => {
    expect(storage.age.get()).toBe(0);

    storage.age.set(1);
    expect(storage.age.get()).toBe(1);

    storage.age.remove();
    expect(storage.age.get()).toBe(0);
  });

  describe('react hooks', () => {
    it('should work', () => {
      const { result } = renderHook(() => storage.age.useValue());
      expect(result.current).toBe(0);
      act(() => {
        storage.age.set(1);
      });
      expect(result.current).toBe(1);
    });

    it('with object', () => {
      const { result } = renderHook(() => storage.setting.useValue());
      expect(result.current).toEqual({ isLogin: false });
      act(() => {
        storage.setting.set({ isLogin: true });
      });
      expect(result.current).toEqual({ isLogin: true });
    });

    it('local storage 中没有初始值，没有多余的 rerender', () => {
      let count = 0;
      const { result } = renderHook(() => {
        count++;
        return storage.setting.useValue();
      });
      expect(count).toBe(1);
      expect(result.current).toEqual({ isLogin: false });

      // 更新 age 不应该触发 rerender
      act(() => {
        storage.age.set(1);
      });
      expect(count).toBe(1);

      // 更新 setting 应该触发 rerender
      act(() => {
        storage.setting.set({ isLogin: true });
      });
      expect(count).toBe(2);
      expect(result.current).toEqual({ isLogin: true });
    });

    it('local storage 中有初始值，没有多余的 rerender', () => {
      // 设置初始值
      storage.age.set(10);
      storage.name.set('foo');
      storage.setting.set({ isLogin: true });
      let count = 0;
      const { result } = renderHook(() => {
        count++;
        return storage.setting.useValue();
      });
      expect(count).toBe(1);
      expect(result.current).toEqual({ isLogin: true });

      // 更新 age 不应该触发 rerender
      act(() => {
        storage.age.set(1);
      });
      expect(count).toBe(1);

      // 更新 setting 应该触发 rerender
      act(() => {
        storage.setting.set({ isLogin: false });
      });
      expect(count).toBe(2);
      expect(result.current).toEqual({ isLogin: false });
    });

    it('createStorageHelper useValue', () => {
      const helper = createStorageHelper('dynamic_hook', 0);
      helper.store.clearAll();
      const { result } = renderHook(() => helper.useValue());
      expect(result.current).toBe(0);
      act(() => {
        helper.set(99);
      });
      expect(result.current).toBe(99);
    });

    it('SSR 场景，local storage 中有初始值', () => {
      // 设置初始值
      storage.age.set(1);
      storage.name.set('foo');
      storage.setting.set({ isLogin: true });

      let count = 0;
      let value;

      function App() {
        value = storage.setting.useValue();
        count++;
        return (
          <>
            <span>{count}</span>
            <span>{value?.isLogin + ''}</span>
          </>
        );
      }

      const container = document.createElement('div');
      // 这里模拟 SSR 的初始化html
      container.innerHTML = `<span>1</span><span>false</span>`;

      const onRecoverableError = vi.fn();

      render(<App />, {
        hydrate: true,
        container,
        onRecoverableError,
      });
      // 这里说明 hydrate 没有报错
      expect(onRecoverableError).not.toHaveBeenCalled();

      // 这里会触发两次渲染，已兼容 SSR 场景
      // 第一次渲染用 默认值
      // 第二次渲染用 local storage 中的值
      expect(value).toEqual({ isLogin: true });
      expect(count).toBe(2);

      // 更新 age 不应该触发 rerender
      act(() => {
        storage.age.set(1);
      });
      expect(count).toBe(2);

      // 更新 setting 应该触发 rerender
      act(() => {
        storage.setting.set({ isLogin: false });
      });
      expect(count).toBe(3);
      expect(value).toEqual({ isLogin: false });
    });
  });

  describe('createStorageHelper', () => {
    it('notifies independent helpers sharing one storage key and never skips a stale write', () => {
      const a = createStorageHelper('shared', 0);
      const b = createStorageHelper('shared', 0);
      a.remove();
      const first = vi.fn();
      const second = vi.fn();
      const stopA = a.subscribe(first);
      const stopB = b.subscribe(second);
      a.set(10);
      b.set(0);
      expect(a.get()).toBe(0);
      expect(b.get()).toBe(0);
      expect(first).toHaveBeenCalledTimes(2);
      expect(second).toHaveBeenCalledTimes(2);
      stopA();
      a.set(5);
      expect(first).toHaveBeenCalledTimes(2);
      expect(second).toHaveBeenCalledTimes(3);
      stopB();
      a.remove();
    });

    it('only notifies matching keys and storage areas across windows', () => {
      const local = createStorageHelper('shared-area', 0);
      const session = createStorageHelper('shared-area', 0, 'session');
      const a = vi.fn();
      const b = vi.fn();
      const stopA = local.subscribe(a);
      const stopB = session.subscribe(b);
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'other',
          storageArea: window.localStorage,
        }),
      );
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'shared-area',
          storageArea: window.localStorage,
        }),
      );
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).not.toHaveBeenCalled();
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: null,
          storageArea: window.sessionStorage,
        }),
      );
      expect(a).toHaveBeenCalledTimes(1);
      expect(b).toHaveBeenCalledTimes(1);
      stopA();
      stopB();
    });

    it('动态 key 读写', () => {
      const helper = createStorageHelper('dynamic_token', '');
      helper.store.clearAll();
      expect(helper.key).toBe('dynamic_token');
      expect(helper.get()).toBe('');
      helper.set('abc');
      expect(helper.get()).toBe('abc');
      helper.remove();
      expect(helper.get()).toBe('');
    });

    it('支持运行时拼接 key', () => {
      const userId = '42';
      const helper = createStorageHelper(`token_${userId}`, '');
      helper.store.clearAll();
      expect(helper.key).toBe('token_42');
      helper.set('secret');
      expect(helper.get()).toBe('secret');
    });

    it('支持对象类型', () => {
      const helper = createStorageHelper('dynamic_obj', { x: 1 });
      helper.store.clearAll();
      expect(helper.get()).toEqual({ x: 1 });
      helper.set({ x: 2 });
      expect(helper.get()).toEqual({ x: 2 });
    });

    it('支持 sessionStorage', () => {
      const helper = createStorageHelper('sess_key', 0, 'session');
      helper.store.clearAll();
      expect(helper.get()).toBe(0);
      helper.set(7);
      expect(helper.get()).toBe(7);
    });
  });
});
