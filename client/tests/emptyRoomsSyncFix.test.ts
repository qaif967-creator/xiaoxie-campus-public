import { afterEach, describe, expect, it } from 'vitest';
import {
  commitEmptyRoomsSnapshot,
  getAvailableEmptyRoomBuildings,
  hydrateJwxtSnapshotsFromStore,
  resetJwxtSnapshotsForTests,
  resolveEmptyRoomBuildingMeta,
  type RuntimeEmptyRoomItem,
} from '../src/data/campusData';

afterEach(() => {
  resetJwxtSnapshotsForTests();
});

describe('空教室同步大快照与楼名修复', () => {
  it('resolveEmptyRoomBuildingMeta 在教务返回非空 building 时优先保留原始值', () => {
    const kept = resolveEmptyRoomBuildingMeta('三教A栋', '3205', '渝北校区');
    expect(kept.canonicalName).toBe('三教A栋');
    expect(kept.roomPrefix).toBe('三教A栋');
    expect(kept.campus).toBe('渝北校区');

    const fallback = resolveEmptyRoomBuildingMeta('', '3205', '');
    expect(fallback.canonicalName).toBe('毓秀楼');
    expect(fallback.roomPrefix).toBe('3');
    expect(fallback.campus).toBe('两江校区');
  });

  it('commitEmptyRoomsSnapshot 在持久化层 > 2KB 抛错时仍先刷新内存态与可选教学楼', async () => {
    const rows: RuntimeEmptyRoomItem[] = Array.from({ length: 40 }, (_, i) => ({
      roomNo: `A-${101 + i}`,
      roomPrefix: '博学楼',
      canonicalName: '博学楼',
      campus: '渝北校区',
      weekday: 3,
      periodStart: 1,
      periodEnd: 2,
      seats: 60 + (i % 4) * 20,
      roomType: '普通教室',
      floor: `${Math.floor(i / 10) + 1}楼`,
    }));
    const serialized = JSON.stringify({ fetchedAt: '2026-12-31T08:00:00Z', rooms: rows });
    expect(serialized.length).toBeGreaterThan(2048);

    const throwingStore = {
      async setItemAsync(_key: string, value: string): Promise<void> {
        if (value.length > 2048) {
          throw new Error('Value exceeds 2048 byte SecureStore limit');
        }
      },
    };

    const res = await commitEmptyRoomsSnapshot(rows, '2026-12-31T08:00:00Z', throwingStore);
    expect(res.appliedCount).toBe(40);
    expect(res.persisted).toBe(false);

    const buildings = getAvailableEmptyRoomBuildings();
    expect(buildings.map((b) => b.canonicalName)).toEqual(['博学楼']);
  });

  it('hydrateJwxtSnapshotsFromStore 能从持久化层恢复大体积空教室快照', async () => {
    const rows: RuntimeEmptyRoomItem[] = Array.from({ length: 30 }, (_, i) => ({
      roomNo: `B-${201 + i}`,
      roomPrefix: '致远楼',
      canonicalName: '致远楼',
      campus: '渝北校区',
      weekday: 4,
      periodStart: 3,
      periodEnd: 4,
    }));
    const payload = JSON.stringify({ fetchedAt: '2026-12-31T09:00:00Z', rooms: rows });
    expect(payload.length).toBeGreaterThan(2048);

    await hydrateJwxtSnapshotsFromStore({
      async getItemAsync(key: string): Promise<string | null> {
        if (key === 'campus_jwxt_empty_rooms_snapshot') return payload;
        return null;
      },
    });

    const buildings = getAvailableEmptyRoomBuildings();
    expect(buildings.map((b) => b.canonicalName)).toEqual(['致远楼']);
  });

  it('未同步空教室时 getAvailableEmptyRoomBuildings 返回空数组，不展示一教至六教或毓秀楼占位', () => {
    expect(getAvailableEmptyRoomBuildings()).toEqual([]);
  });
});
