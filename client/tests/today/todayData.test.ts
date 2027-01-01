import { describe, expect, it } from 'vitest';
import {
  getCreditSummary,
  getPackTables,
  getStudentProfile,
  OFFICIAL_TABLE_NAMES,
  PACK_ISOLATION,
  PERSONAL_TABLE_NAMES,
  resolveBuilding,
} from '../../src/data/campusData';
import { answerLocal } from '../../src/assistant/localAnswer';

describe('今日数据层与本地问答对账', () => {
  it('官方公开包与个人快照分表隔离且学分双口径对账=163/150.5/13.5/12.5与GPA2.4', () => {
    const { official, personal } = getPackTables();
    const officialKeys = new Set(Object.keys(official));
    const personalKeys = new Set(Object.keys(personal));

    for (const key of officialKeys) {
      expect(personalKeys.has(key)).toBe(false);
    }
    expect(personalKeys.has('documents')).toBe(false);
    expect(personalKeys.has('notices')).toBe(false);

    const declaredOfficial = new Set<string>(OFFICIAL_TABLE_NAMES);
    for (const name of PERSONAL_TABLE_NAMES) {
      expect(declaredOfficial.has(name)).toBe(false);
    }
    expect(PACK_ISOLATION.officialPack).toBe('official');
    expect(PACK_ISOLATION.personalPack).toBe('personal_snapshot');

    const credit = getCreditSummary();
    expect(credit.required).toBe(163);
    expect(credit.earned).toBe(150.5);
    expect(credit.gapByModule).toBe(13.5);
    expect(credit.netDiff).toBe(12.5);
    expect(credit.officialGpa).toBe('2.4');
    expect(credit.modules.length).toBe(7);

    const profile = getStudentProfile();
    expect(profile.name).toBe('廖运强');
    expect(profile.college).toBe('经济学院');
    expect(profile.major).toBe('金融工程');
    expect(profile.grade).toBe('2023');

    expect(personal.grades.length).toBe(80);
    expect(official.documents.length).toBe(29);
    expect(official.doc_chunks.length).toBe(664);
  });

  it('本地问答：还差多少学分毕业/这周有哪些课/三教空教室走同源已对账数据', () => {
    const creditAns = answerLocal('我还差多少学分毕业');
    expect(creditAns.handled).toBe(true);
    expect(creditAns.card?.type).toBe('credit');
    expect(creditAns.text).toContain('150.5');
    expect(creditAns.text).toContain('163');
    expect(creditAns.text).toContain('13.5');
    expect(creditAns.text).toContain('12.5');
    expect(creditAns.text).toContain('2.4');

    const timetableAns = answerLocal('我这周有哪些课');
    expect(timetableAns.handled).toBe(true);
    expect(timetableAns.card?.type).toBe('timetable');
    expect(timetableAns.text).toContain('金融工程学');
    expect(timetableAns.text).toContain('3319');
    expect(timetableAns.text).toContain('3120');
    expect(timetableAns.text).toContain('形势与政策');

    const emptyRoomAns = answerLocal('三教有哪些空教室');
    expect(emptyRoomAns.handled).toBe(true);
    expect(emptyRoomAns.card?.type).toBe('empty_room');
    if (emptyRoomAns.card?.type === 'empty_room') {
      expect(emptyRoomAns.card.building).toBe('毓秀楼');
    }
    expect(emptyRoomAns.text).toContain('毓秀楼');

    expect(resolveBuilding('3教')).toMatchObject({
      canonicalName: '毓秀楼',
      roomPrefix: '3',
    });
    expect(resolveBuilding('毓秀楼')).toMatchObject({
      canonicalName: '毓秀楼',
      roomPrefix: '3',
    });
  });
});
