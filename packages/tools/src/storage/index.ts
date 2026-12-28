import { isEqual } from 'es-toolkit';
import { useSyncExternalStore } from 'react';
import type { StoreType } from 'store2';
import baseStore from 'store2';

type StorageType = 'local' | 'session';

interface CreateStorageConfig<T> {
  /**
   * key 是 存储在 storage 中的 key
   * value 是默认值, 默认值是必须设置的
   * value 给 类型，用于类型推导
   */
  DataMap: new () => T;
  /**
   * 命名空间，会在存储的 key 前面加上 `namespace.` 前缀
   * 不传或传空字符串时，直接使用原始 key（适用于兼容老项目已有 key）
   */
  namespace?: string;
  /**
   * 默认创建 localStorage 的存储
   * 如果需要创建 sessionStorage 的存储，需要传入 storageType: "session"
   * @default "local"
   */
  storageType?: StorageType;
}
// Only subscribed keys are retained; dynamic helpers can be garbage collected.
const subscriptions = new WeakMap<
  StoreType['local'],
  Map<string, Set<() => void>>
>();

export class StorageHelper<V = any> {
  /**
   * 用来缓存当前值
   * - 防止值是 object 的时候，每次 get 都都返回新的对象，导致 react 的 重复渲染
   * - 在 set 时，如果值没有发生变化，则不触发 storage 事件
   * - 在 get 时，如果值没有发生变化，则直接返回缓存的值
   */
  private currentValue: V | undefined = undefined;
  constructor(
    public store: StoreType['local'],
    public key: string,
    public defaultValue: V,
  ) {
    this.currentValue = this.defaultValue;
  }

  get(): V | undefined {
    const r = this.store.get(this.key) ?? this.defaultValue;
    if (!isEqual(r, this.currentValue)) {
      this.currentValue = r;
    }
    return this.currentValue;
  }

  /**
   * 设置为 undefined 时，会删除该 key
   */
  set(v: V | undefined): void {
    // Compare with storage, not this helper's potentially stale cache.
    const previous = this.store.get(this.key);
    if (v === undefined) {
      if (previous == null && !this.store.has(this.key)) return;
      this.store.remove(this.key);
    } else {
      if (isEqual(v, previous)) return;
      this.store.set(this.key, v);
    }
    this.get();
    // Notify every subscriber of this store/key, including other helpers.
    const listeners = subscriptions.get(this.store)?.get(this.key);
    // Snapshot the subscriptions: callbacks can subscribe/unsubscribe during notification.
    if (listeners) Array.from(listeners).forEach((listener) => listener());
  }

  remove(): void {
    this.set(undefined);
  }

  /** Subscribe to same-window changes and relevant cross-window storage events. */
  subscribe = (listener: () => void) => {
    let keys = subscriptions.get(this.store);
    if (!keys) {
      keys = new Map();
      subscriptions.set(this.store, keys);
    }
    let listeners = keys.get(this.key);
    if (!listeners) {
      listeners = new Set();
      keys.set(this.key, listeners);
    }
    // A distinct wrapper makes repeated subscriptions independently removable.
    const notify = () => listener();
    listeners.add(notify);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== this.key) return;
      // store2 uses a fallback in environments where browser storage is unavailable.
      // Native storage events for another area must not notify this subscriber.
      const area =
        this.store === baseStore.local
          ? baseStore._.areas.local
          : this.store === baseStore.session
            ? baseStore._.areas.session
            : undefined;
      if (event.storageArea && area && event.storageArea !== area) return;
      listener();
    };
    if (typeof window !== 'undefined')
      window.addEventListener('storage', onStorage);

    return () => {
      listeners.delete(notify);
      if (!listeners.size && keys.get(this.key) === listeners)
        keys.delete(this.key);
      if (typeof window !== 'undefined')
        window.removeEventListener('storage', onStorage);
    };
  };

  /**
   * 这是 react hooks 的 useValue 的实现
   */
  useValue() {
    return useSyncExternalStore(
      this.subscribe,
      this.getSnapshot,
      this.getServerSnapshot,
    );
  }
  private getSnapshot = this.get.bind(this);
  private getServerSnapshot = () => {
    return this.defaultValue;
  };
}

/**
 * 创建单个动态 key 的存储项
 * 适用于 key 在运行时才确定的场景（如兼容老项目的动态 key）
 *
 * 注意：在 React 组件中使用 useValue 时，需要保证实例引用稳定（在组件外创建或用 useRef 持有）
 */
export function createStorageHelper<V>(
  key: string,
  defaultValue: V,
  storageType: StorageType = 'local',
): StorageHelper<V> {
  const store: StoreType['local'] = baseStore[storageType];
  return new StorageHelper(store, key, defaultValue);
}

/**
 * 创建 localStorage 或 sessionStorage 的存储
 */
export function createStorage<T extends Record<string, any>>(
  config: CreateStorageConfig<T>,
) {
  const { DataMap, namespace, storageType = 'local' } = config;

  const store: StoreType['local'] = baseStore[storageType];

  const storage: any = {
    _store: store,
  };
  const storageMap = new DataMap();
  Object.keys(storageMap).forEach((key) => {
    storage[key] = new StorageHelper(
      store,
      namespace ? `${namespace}.${String(key)}` : String(key),
      storageMap[key],
    );
  });
  return storage as {
    [key in keyof T]: StorageHelper<T[key]>;
  } & {
    /**
     * store2 的实例
     * 一般情况下不需要使用 这里暴露出去主要是写测试时使用
     */
    _store: typeof store;
  };
}
