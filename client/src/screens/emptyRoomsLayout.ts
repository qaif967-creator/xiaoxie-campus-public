import type { EmptyRoomDetailItem } from '../data/campusData';

export interface GroupedEmptyRoomItem {
  roomNo: string;
  shortLabel: string;
  seats?: number;
  roomType?: string;
}

export interface EmptyRoomFloorGroup {
  floorKey: string;
  floorOrder: number;
  rooms: GroupedEmptyRoomItem[];
}

/** 从楼层字段或房号数字推断楼层标签（如 "3" / "博学楼301" / "3205" -> "3楼" / "2楼"）。 */
export function extractRoomFloor(roomNo: string, floor?: string): string {
  const rawFloor = String(floor ?? '').trim();
  const floorDigits = rawFloor.match(/(\d{1,2})/);
  if (floorDigits) {
    const n = Number(floorDigits[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 30) {
      return `${n}楼`;
    }
  }
  const cleanRoom = String(roomNo ?? '').trim();
  // 匹配「3205」（首数字为教学楼号，次位为楼层）
  const fourDigit = cleanRoom.match(/^\d(\d)\d{2}[A-Za-z]?$/);
  if (fourDigit) {
    const n = Number(fourDigit[1]);
    if (n >= 1 && n <= 9) return `${n}楼`;
  }
  // 匹配「博学楼301」「A405」「3-201」「1教203」等
  const trailingRoom = cleanRoom.match(/(\d{1,2})\d{2}(?:\D.*)?$/);
  if (trailingRoom) {
    const n = Number(trailingRoom[1]);
    if (n >= 1 && n <= 30) return `${n}楼`;
  }
  return '其他';
}

/** 去除与当前教学楼重复的前缀（如在「博学楼」分组下将「博学楼301」精简为「301」）。 */
export function formatShortRoomLabel(roomNo: string, buildingName: string): string {
  const raw = String(roomNo ?? '').trim();
  const b = String(buildingName ?? '').trim();
  if (!raw || !b) return raw;
  const escaped = b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripped = raw
    .replace(new RegExp(`^${escaped}[\\s\\-·]*`), '')
    .trim();
  return stripped.length > 0 ? stripped : raw;
}

/** 按楼层聚合空教室并按楼层数字升序、房号自然序排列。 */
export function groupEmptyRoomsByFloor(
  items: EmptyRoomDetailItem[],
  buildingName: string,
): EmptyRoomFloorGroup[] {
  const map = new Map<string, EmptyRoomFloorGroup>();
  for (const item of items) {
    const floorKey = extractRoomFloor(item.roomNo, item.floor);
    const numMatch = floorKey.match(/^(\d+)楼$/);
    const floorOrder = numMatch ? Number(numMatch[1]) : 999;
    let group = map.get(floorKey);
    if (!group) {
      group = { floorKey, floorOrder, rooms: [] };
      map.set(floorKey, group);
    }
    group.rooms.push({
      roomNo: item.roomNo,
      shortLabel: formatShortRoomLabel(item.roomNo, buildingName),
      seats: item.seats,
      roomType: item.roomType,
    });
  }
  const groups = Array.from(map.values()).sort((a, b) => a.floorOrder - b.floorOrder);
  for (const g of groups) {
    g.rooms.sort((a, b) =>
      a.shortLabel.localeCompare(b.shortLabel, 'zh-CN', { numeric: true }),
    );
  }
  return groups;
}
