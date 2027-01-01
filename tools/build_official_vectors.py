"""构建西南政法大学官方制度库预计算 Int8 语义向量索引（v2.5.0 / R-33）。

输入：client/assets/official_pack.json（29 份官方制度，664 条条款切片）
输出：client/assets/official_vectors.json（< 500 KB，96 维 SVD/LSA Int8 量化 + 西政同义词表）

特性：
- 零外部网络与模型服务依赖，纯 Python + numpy 确定性生成；
- 内置 65+ 组西政校园口语 ↔ 官方制度术语同义词概念表；
- 分词与客户端 client/src/kb/hybridSearch.ts 严格对齐（CJK 2-gram + 短词 + ASCII/数字词元）；
- 内置 12 条典型西政口语化查询基准自检，断言 Top-3 命中率 >= 11/12。
"""
from __future__ import annotations

import base64
import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Dict, List, Set, Tuple

import numpy as np

REPO_ROOT = Path(__file__).resolve().parent.parent
PACK_PATH = REPO_ROOT / "client" / "assets" / "official_pack.json"
OUT_PATH = REPO_ROOT / "client" / "assets" / "official_vectors.json"

DIM = 96
MAX_VOCAB = 1800

STOPWORDS: Set[str] = {
    "的", "了", "在", "是", "我", "有", "和", "就", "不", "人", "都", "一", "一个",
    "上", "也", "很", "到", "说", "要", "去", "你", "会", "着", "没有", "看", "好",
    "自己", "这", "那", "什么", "怎么", "如何", "请问", "帮我", "一下", "关于", "总结",
    "西南", "南政", "政法", "法大", "大学", "西南政法大学", "学校", "我校", "本办",
    "办法", "规定", "实施", "细则", "管理", "工作", "有关", "相关", "以及", "或者",
    "应当", "可以", "不得", "根据", "制定", "执行", "进行", "情况", "要求", "条件",
    "是否", "能否", "能拿", "会有", "会被", "需要", "申请", "办理", "多少", "怎样",
    "吗", "呢", "啊", "吧", "哦", "嘛",
}

# 65+ 组西政校园口语 ↔ 官方术语同义词概念表（每组键为概念名，值为双向触发与扩展词）
CAMPUS_SYNONYMS: Dict[str, List[str]] = {
    "挂科": ["挂科", "不及格", "未通过", "考核不合格", "未取得学分", "红灯", "没过"],
    "退学": ["退学", "退学处理", "注销学籍", "学籍注销", "清退", "开除"],
    "学业警示": ["学业警示", "预警", "黄牌", "红牌", "警示通知", "学业预警", "警告"],
    "降级": ["降级", "留级", "编入下一年级", "跟班重读", "延长学习年限"],
    "延毕": ["延毕", "延期毕业", "延长学习年限", "结业", "结业换毕业", "最长修业年限"],
    "补考": ["补考", "缓考", "重新考核", "正考", "重考"],
    "重修": ["重修", "重新学习", "跟班重修", "刷分", "刷绩点", "再修"],
    "缓考": ["缓考", "推迟考试", "延期考试", "生病考不了", "生病缺考", "请假缺考", "病假考试"],
    "旷考": ["旷考", "无故缺考", "缺考", "没去考试", "零分"],
    "作弊": ["作弊", "违纪", "违规", "抄袭", "夹带", "替考", "代考", "舞弊", "考试违规"],
    "处分": ["处分", "记过", "留校察看", "开除学籍", "严重警告", "警告处分", "违纪处理"],
    "申诉": ["申诉", "复核", "异议", "查卷", "成绩复核", "申辩"],
    "保研": ["保研", "推免", "免试攻读", "推荐免试", "硕士研究生", "推免生", "直博"],
    "绩点": ["绩点", "gpa", "GPA", "平均学分绩点", "学分绩点", "综合测评", "排名", "加权"],
    "学位": ["学位", "学位证", "学士学位", "授位", "授予学士学位", "毕业证", "双证"],
    "四六级": ["四六级", "cet", "英语四级", "英语六级", "外语水平", "大学英语", "以考代修"],
    "转专业": ["转专业", "换专业", "转学", "异动", "学籍异动", "大一转专业", "跨学院转"],
    "休学": ["休学", "复学", "暂停学业", "保留学籍", "保留入学资格"],
    "退学复学": ["退学后", "重新入学", "恢复学籍", "学籍恢复"],
    "请假": ["请假", "病假", "事假", "考勤", "旷课", "缺勤", "缺课", "早退", "迟到"],
    "选课": ["选课", "抢课", "退课", "补选", "改选", "预选", "正选", "退补选", "选修课"],
    "退课": ["退课", "退选", "取消选课", "删课", "中途退课"],
    "辅修": ["辅修", "辅修专业", "双学位", "第二学位", "辅修学位", "跨专业辅修"],
    "微专业": ["微专业", "模块课程", "跨学科微专业", "微专业报名", "微专业结业"],
    "二课": ["第二课堂", "二课", "素拓", "素质拓展", "成绩单制度", "创新创业学分", "校园活动学分"],
    "论文": ["毕业论文", "毕业设计", "论文", "选题", "开题", "答辩", "盲审", "抽检"],
    "查重": ["查重", "重复率", "学术不端", "论文作假", "代写", "抄袭检测", "剽窃", "造假"],
    "体测": ["体测", "体质测试", "体育保健课", "免测", "免予执行", "保健班", "体育免测", "残障体育"],
    "实习": ["实习", "专业实习", "毕业实习", "见习", "集中实习", "分散实习", "实践基地"],
    "交换": ["交换", "交换生", "交流学习", "境内外交流", "出国交换", "赴境外", "访学", "学分认定"],
    "学分认定": ["学分认定", "成绩认定", "学分转换", "课程替代", "冲抵", "转换学分"],
    "以考代修": ["以考代修", "免修", "免听", "自修", "考试替代"],
    "改学籍": ["改学籍", "更改学籍", "修改学籍信息", "改名字", "改身份证", "学籍信息勘误", "基本信息修改"],
    "教材": ["教材", "课本", "订书", "退书", "教材选用", "本科教材"],
    "实验室": ["实验室", "实验教学", "实验实训", "实验室安全", "危化品", "开放实验室"],
    "听课": ["听课", "随堂听课", "督导", "教学质量", "评教"],
    "奖学金": ["奖学金", "评优", "评奖", "国奖", "国家奖学金", "励志", "奖助"],
    "助学金": ["助学金", "资助", "困难认定", "助学贷款", "勤工助学"],
    "毕业": ["毕业", "准予毕业", "毕业审核", "结业", "肄业", "毕业资格"],
    "入学": ["入学", "新生", "注册", "报到", "学籍注册", "复查"],
    "考场": ["考场", "考试纪律", "准考证", "身份证", "闭卷", "开卷", "携带手机", "交卷"],
    "手机": ["手机", "电子设备", "通讯工具", "智能手表", "耳机", "关闭电源"],
    "替考": ["替考", "代考", "枪手", "冒名顶替", "代替他人考试"],
    "抄袭": ["抄袭", "偷看", "传递纸条", "夹带资料", "照抄"],
    "成绩": ["成绩", "分数", "平时成绩", "卷面成绩", "期末成绩", "总评", "及格线", "60分"],
    "学分": ["学分", "总学分", "必修学分", "选修学分", "实践学分", "毕业学分", "学分制"],
    "课程": ["课程", "必修课", "选修课", "通识课", "专业课", "新开课程", "先修课程"],
    "重读": ["重读", "留级", "跟读", "下一年级"],
    "休学创业": ["休学创业", "创新创业", "创业休学"],
    "服兵役": ["服兵役", "参军", "入伍", "退役", "当兵", "保留学籍入伍"],
    "开题": ["开题", "开题报告", "论文进度", "指导教师", "导师"],
    "答辩": ["答辩", "论文答辩", "二次答辩", "成绩评定", "优秀论文"],
    "免试": ["免试", "推免", "保研资格", "加分项", "科研加分", "竞赛加分"],
    "排名": ["排名", "专业排名", "成绩排名", "综合排名", "前百分之"],
    "学费": ["学费", "欠费", "缴费", "缓交", "学籍注册"],
    "证书": ["证书", "学位证", "毕业证", "结业证", "辅修证", "微专业证书", "遗失补办"],
    "跨校": ["跨校", "访学", "交流生", "校际交流", "线上慕课"],
    "实践": ["实践", "实践教学", "实习基地", "模拟法庭", "实训"],
    "科研": ["科研", "教改", "教学改革", "研究项目", "课题", "立项"],
    "专业": ["专业", "专业建设", "一流专业", "特色专业", "培养方案"],
    "学制": ["学制", "四年制", "三年", "六年", "弹性学制", "修业年限"],
    "免听": ["免听", "自学", "冲突选课", "时间冲突", "免修不免考"],
    "重修费": ["重修", "补考资格", "考核资格", "取消考试资格"],
    "学位论文": ["学位论文", "毕业论文", "论文作假", "学术不端", "撤消学位", "撤销学位"],
    "考勤": ["考勤", "点名", "缺勤", "三分之一", "取消考试资格", "旷课"],
    "文化素质": ["文化素质", "通识教育", "素质教育", "文化基地"],
}

# 用于 12 条典型西政口语化查询的基准自检（期望 Top-3 至少命中一个目标文档标题子串）
BENCHMARK_QUERIES: List[Tuple[str, List[str]]] = [
    ("挂科几门会被退学", ["学籍管理办法"]),
    ("保研需要什么条件", ["推荐优秀应届本科毕业生免试攻读硕士学位"]),
    ("四六级没过能拿学位证吗", ["学士学位授予", "以考代修"]),
    ("考试作弊怎么处分", ["考试违规处理办法"]),
    ("生病考不了试怎么申请缓考", ["考试管理办法", "学籍管理办法"]),
    ("大一转专业有什么条件", ["转学、转专业管理办法"]),
    ("怎么申请辅修专业", ["辅修管理办法"]),
    ("毕业论文查重率要求", ["学位论文作假行为处理", "毕业论文"]),
    ("体测免测怎么申请", ["体育保健课管理办法"]),
    ("第二课堂学分怎么算", ["第二课堂成绩单制度"]),
    ("微专业怎么报名", ["微专业建设管理办法"]),
    ("出国交换学分怎么认定", ["赴境内外高校交流学习学分认定办法"]),
]


def tokenize(text: str) -> List[str]:
    """与客户端 hybridSearch.ts 完全一致的中英文分词器。"""
    normalized = re.sub(r"[\r\n\t]+", " ", (text or "").lower()).strip()
    if not normalized:
        return []
    tokens: List[str] = []
    for w in re.findall(r"[a-z0-9_]{2,}", normalized):
        if w not in STOPWORDS:
            tokens.append(w)
    for run in re.findall(r"[\u4e00-\u9fff]+", normalized):
        if len(run) == 1:
            if run not in STOPWORDS:
                tokens.append(run)
            continue
        for i in range(len(run) - 1):
            bg = run[i : i + 2]
            if bg not in STOPWORDS:
                tokens.append(bg)
        if 2 <= len(run) <= 4 and run not in STOPWORDS:
            tokens.append(run)
    return tokens


def find_matched_synonym_terms(text: str) -> List[str]:
    low = (text or "").lower()
    extra: List[str] = []
    for group_key, terms in CAMPUS_SYNONYMS.items():
        if any(t.lower() in low for t in terms):
            extra.append(group_key)
            extra.extend(terms)
    return extra


def quantize_int8_b64(arr: np.ndarray) -> str:
    q = np.clip(np.round(arr * 127.0), -127, 127).astype(np.int8)
    return base64.b64encode(q.tobytes()).decode("ascii")


def main() -> None:
    pack = json.loads(PACK_PATH.read_text(encoding="utf-8"))
    tables = pack["tables"]
    docs = {str(d["id"]): d for d in tables["documents"]}
    chunks = tables["doc_chunks"]
    n_docs = len(chunks)

    # 1. 为每个 chunk 构造增强语义文本并分词
    chunk_tokens_list: List[List[str]] = []
    doc_freq: Counter[str] = Counter()

    for ch in chunks:
        doc = docs.get(str(ch["document_id"]), {})
        title = str(doc.get("title") or "")
        # 去掉统一学校前缀，避免 29 篇标题都被“西南政法大学”稀释
        short_title = title.replace("西南政法大学", "").strip()
        chapter = str(ch.get("chapter") or "")
        article_no = str(ch.get("article_no") or "")
        body = str(ch.get("text") or "")

        # 标题（加权 2 次）+ 章节 + 条号 + 正文
        combined = f"{short_title} {short_title} {chapter} {article_no} {body}"
        toks = tokenize(combined)

        # 命中口语概念表时追加对应概念名与同义词（轻权重，保证语义桥接）
        syn_terms = find_matched_synonym_terms(f"{short_title} {body}")
        if syn_terms:
            syn_toks = tokenize(" ".join(syn_terms))
            toks.extend(syn_toks)

        chunk_tokens_list.append(toks)
        for t in set(toks):
            doc_freq[t] += 1

    # 2. 筛选词表：去除极低频（df < 2）与过于泛滥（df > 0.72 * N）的词元，按 df*log(N/df) 信息量选前 MAX_VOCAB
    candidates: List[Tuple[float, str]] = []
    for tok, df in doc_freq.items():
        if df < 2 or df > n_docs * 0.72:
            continue
        score = df * math.log((n_docs + 1.0) / (df + 0.5))
        candidates.append((score, tok))
    candidates.sort(key=lambda x: (-x[0], x[1]))

    # 强制保留所有同义词概念关键词（只要出现至少 1 次）
    vocab_set: Set[str] = set()
    vocab: List[str] = []
    for terms in CAMPUS_SYNONYMS.values():
        for t in tokenize(" ".join(terms)):
            if doc_freq.get(t, 0) >= 1 and t not in vocab_set:
                vocab_set.add(t)
                vocab.append(t)
    for _, tok in candidates:
        if len(vocab) >= MAX_VOCAB:
            break
        if tok not in vocab_set:
            vocab_set.add(tok)
            vocab.append(tok)

    vocab_idx = {t: i for i, t in enumerate(vocab)}
    v_size = len(vocab)
    idf = np.array(
        [round(math.log(1.0 + (n_docs + 1.0) / (doc_freq.get(t, 1) + 0.5)), 4) for t in vocab],
        dtype=np.float32,
    )

    # 3. 构造子线性 TF-IDF 矩阵并 L2 归一化
    X = np.zeros((n_docs, v_size), dtype=np.float32)
    for i, toks in enumerate(chunk_tokens_list):
        tf = Counter(toks)
        for t, c in tf.items():
            j = vocab_idx.get(t)
            if j is not None:
                X[i, j] = (1.0 + math.log(c)) * idf[j]
        norm = float(np.linalg.norm(X[i]))
        if norm > 1e-8:
            X[i] /= norm

    # 4. 截断 SVD (LSA) 得到 96 维稠密语义向量
    U, S, Vt = np.linalg.svd(X, full_matrices=False)
    k = min(DIM, U.shape[1])
    doc_embs = U[:, :k] * S[:k]
    doc_norms = np.linalg.norm(doc_embs, axis=1, keepdims=True)
    doc_embs = np.where(doc_norms > 1e-8, doc_embs / np.maximum(doc_norms, 1e-8), 0.0).astype(np.float32)

    # 查询投影矩阵 P = Vt[:k].T (V x k)，按行缩放后 Int8 量化
    proj = Vt[:k, :].T.astype(np.float32)
    proj_scales = np.max(np.abs(proj), axis=1)
    proj_scales = np.where(proj_scales > 1e-8, proj_scales, 1.0).astype(np.float32)
    proj_norm = proj / proj_scales[:, None]
    proj_b64 = quantize_int8_b64(proj_norm)

    items = []
    for i, ch in enumerate(chunks):
        items.append(
            {
                "id": str(ch["id"]),
                "docId": str(ch["document_id"]),
                "vecB64": quantize_int8_b64(doc_embs[i]),
            }
        )

    payload = {
        "version": 1,
        "dim": int(k),
        "quantization": "int8",
        "model": "swupl-lsa-int8-v1",
        "chunkCount": n_docs,
        "vocab": vocab,
        "idf": [round(float(x), 4) for x in idf],
        "projScales": [round(float(x), 5) for x in proj_scales],
        "projB64": proj_b64,
        "items": items,
        "synonyms": CAMPUS_SYNONYMS,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    json_text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    OUT_PATH.write_text(json_text, encoding="utf-8")
    size_kb = len(json_text.encode("utf-8")) / 1024.0
    print(f"Generated {OUT_PATH} ({size_kb:.1f} KB), dim={k}, vocab={v_size}, chunks={n_docs}, synonyms={len(CAMPUS_SYNONYMS)}")

    # 5. 自检：使用量化解码后的向量与同义词 BM25 跑 RRF 混合检索验证 12 条西政口语查询
    decoded_doc_vecs = np.stack(
        [np.frombuffer(base64.b64decode(it["vecB64"]), dtype=np.int8).astype(np.float32) / 127.0 for it in items]
    )
    decoded_proj = (
        np.frombuffer(base64.b64decode(proj_b64), dtype=np.int8)
        .astype(np.float32)
        .reshape(v_size, k)
        * proj_scales[:, None]
    )

    # 预建与客户端一致的原始文本词频索引用于 BM25 验算
    raw_tf_list: List[Counter[str]] = []
    raw_dl: List[int] = []
    raw_df: Counter[str] = Counter()
    raw_titles: List[str] = []
    for ch in chunks:
        doc = docs.get(str(ch["document_id"]), {})
        title = str(doc.get("title") or "")
        raw_titles.append(title)
        toks = tokenize(f"{title.replace('西南政法大学', '')} {ch.get('article_no', '')} {ch.get('text', '')}")
        tf = Counter(toks)
        raw_tf_list.append(tf)
        raw_dl.append(max(1, len(toks)))
        for t in tf:
            raw_df[t] += 1
    avgdl = sum(raw_dl) / max(1, len(raw_dl))

    passed = 0
    for query, expected_subs in BENCHMARK_QUERIES:
        orig_toks = tokenize(query)
        exp_terms = find_matched_synonym_terms(query)
        exp_toks = tokenize(" ".join(exp_terms))

        # 查询向量
        q_weights: Counter[str] = Counter()
        for t in orig_toks:
            q_weights[t] += 1.0
        for t in exp_toks:
            if t not in q_weights:
                q_weights[t] += 0.45
        q_dense = np.zeros(k, dtype=np.float32)
        for t, w in q_weights.items():
            j = vocab_idx.get(t)
            if j is not None:
                q_dense += (w * float(idf[j])) * decoded_proj[j]
        q_norm = float(np.linalg.norm(q_dense))
        if q_norm > 1e-8:
            q_dense /= q_norm
        vec_scores = decoded_doc_vecs @ q_dense

        # BM25（原始词权 1.0，扩展同义词权 0.55）
        bm25_scores = np.zeros(n_docs, dtype=np.float32)
        k1, b = 1.5, 0.75
        seen_qt: Set[str] = set()
        for qt, w in q_weights.items():
            if qt in seen_qt:
                continue
            seen_qt.add(qt)
            df_t = raw_df.get(qt, 0)
            if df_t == 0:
                continue
            idf_t = math.log(1.0 + (n_docs - df_t + 0.5) / (df_t + 0.5))
            q_boost = 1.0 if qt in orig_toks else 0.55
            for i in range(n_docs):
                f = raw_tf_list[i].get(qt, 0)
                if f > 0:
                    bm25_scores[i] += q_boost * idf_t * (f * (k1 + 1.0)) / (f + k1 * (1.0 - b + b * raw_dl[i] / avgdl))
                if qt in raw_titles[i].lower():
                    bm25_scores[i] += q_boost * 0.45

        vec_order = np.argsort(-vec_scores)
        bm25_order = np.argsort(-bm25_scores)
        vec_rank = np.empty(n_docs, dtype=np.int32)
        bm25_rank = np.empty(n_docs, dtype=np.int32)
        vec_rank[vec_order] = np.arange(1, n_docs + 1)
        bm25_rank[bm25_order] = np.arange(1, n_docs + 1)

        fused = 0.55 / (30.0 + vec_rank) + 0.45 / (30.0 + bm25_rank)
        top_idx = np.argsort(-fused)[:10]

        # 按每篇文档最多占 3 条去重取 Top-3 文档
        top3_titles: List[str] = []
        seen_docs: Counter[str] = Counter()
        for idx in top_idx:
            did = str(chunks[int(idx)]["document_id"])
            if seen_docs[did] >= 3:
                continue
            seen_docs[did] += 1
            top3_titles.append(raw_titles[int(idx)])
            if len(top3_titles) >= 3:
                break

        hit = any(any(sub in t for sub in expected_subs) for t in top3_titles)
        if hit:
            passed += 1
        mark = "OK" if hit else "MISS"
        short_top = [t.replace("西南政法大学", "")[:16] for t in top3_titles]
        print(f"  [{mark}] {query} -> {short_top}")

    print(f"Benchmark Top-3 recall: {passed}/{len(BENCHMARK_QUERIES)}")
    if size_kb >= 500.0:
        raise SystemExit(f"FAIL: official_vectors.json too large ({size_kb:.1f} KB >= 500 KB)")
    if passed < 11:
        raise SystemExit(f"FAIL: benchmark recall too low ({passed}/{len(BENCHMARK_QUERIES)} < 11)")


if __name__ == "__main__":
    main()
