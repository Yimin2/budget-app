/* 홈 '돈 흐름' 그림의 자리 계산 (순수 함수, 화면과 떼어 테스트해요) */

export interface FlowBox {
  top: number;
  height: number;
}

export interface FlowColumn {
  /** 노드마다 값 (원). 0 이하도 최소 높이로 보여요 */
  values: number[];
}

export interface FlowLayoutOptions {
  /** 그림 높이(px) */
  height: number;
  /** 노드 최소 높이(px): 이름 · 금액 두 줄이 들어가는 높이 */
  minNode: number;
  /** 노드 사이 틈(px) */
  gap: number;
}

/**
 * 칸마다 노드 자리. 높이 = 최소 높이 + 값 × 같은 배율 (모든 칸이 같은 배율이라 굵기를 견줄 수 있어요).
 * 배율은 가장 꽉 찬 칸이 그림 높이에 딱 맞게, 칸은 세로 가운데 정렬
 */
export function flowLayout(columns: FlowColumn[], opts: FlowLayoutOptions): FlowBox[][] {
  const { height, minNode, gap } = opts;
  let scale = Infinity;
  for (const c of columns) {
    const n = c.values.length;
    const sum = c.values.reduce((s, v) => s + Math.max(0, v), 0);
    if (n === 0 || sum <= 0) continue;
    const room = height - gap * (n - 1) - minNode * n;
    scale = Math.min(scale, Math.max(0, room) / sum);
  }
  if (!Number.isFinite(scale)) scale = 0;
  return columns.map((c) => {
    const heights = c.values.map((v) => minNode + Math.max(0, v) * scale);
    const used = heights.reduce((s, h) => s + h, 0) + gap * Math.max(0, heights.length - 1);
    let y = Math.max(0, (height - used) / 2);
    return heights.map((h) => {
      const box = { top: round(y), height: round(h) };
      y += h + gap;
      return box;
    });
  });
}

/**
 * 노드 한쪽 면에 이어지는 띠의 자리: 노드 위에서부터 차례로 쌓고, 굵기 = 띠 값 × (노드 높이 ÷ 노드 값).
 * 노드 값이 띠 합보다 크면 아래가 비고, 작으면(값 0) 띠 합으로 나눠 꽉 채워요
 */
export function stackLinks(box: FlowBox, nodeValue: number, linkValues: number[]): FlowBox[] {
  const total = linkValues.reduce((s, v) => s + Math.max(0, v), 0);
  const base = Math.max(nodeValue, total);
  const k = base > 0 ? box.height / base : 0;
  let y = box.top;
  return linkValues.map((v) => {
    const h = Math.max(0, v) * k;
    const b = { top: round(y), height: round(h) };
    y += h;
    return b;
  });
}

/** 왼쪽 띠 자리(from) → 오른쪽 띠 자리(to)를 잇는 곡선 띠 (가로 0~100) */
export function ribbonPath(from: FlowBox, to: FlowBox): string {
  const a0 = from.top;
  const a1 = from.top + from.height;
  const b0 = to.top;
  const b1 = to.top + to.height;
  return `M0 ${a0} C50 ${a0} 50 ${b0} 100 ${b0} L100 ${b1} C50 ${b1} 50 ${a1} 0 ${a1} Z`;
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}
