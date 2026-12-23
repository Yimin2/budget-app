/**
 * 가계부 데이터 모델 — 모든 모듈이 공유하는 단일 출처.
 * 금액은 원 단위 정수(Won). 날짜는 로컬 기준 'YYYY-MM-DD', 월은 'YYYY-MM'.
 * 시트 구조와 1:1 대응 (PLAN.md 5장). 삭제는 행을 지우지 않고 deleted=true.
 */

export type Won = number;
export type ISODate = string; // 'YYYY-MM-DD'
export type YearMonth = string; // 'YYYY-MM'
export type Timestamp = string; // ISO 8601 date-time
export type Id = string;

export type LedgerKind = 'shared' | 'personal';

/**
 * 통장 역할 (2026-12 구성: 사람마다 생활비 · 용돈, 함께 월급 · 이벤트 · 저수지). personal 가계부의 기본 통장은 allowance(용돈).
 * 시트와 맞추려고 값은 그대로 둬요 — 'fixed' 가 사람마다 있는 생활비 통장이에요
 */
export type AccountRole =
  | 'income' // 월급통장 (예전 사람별 수입통장)
  | 'fixed' // 생활비 (사람마다, 주인 = 그 사람). 주인 없는 것은 예전 함께 쓰는 고정지출통장 — 열 때 정리로 닫아요
  | 'event' // 이벤트통장 (함께)
  | 'reservoir' // 저수지통장 (함께)
  | 'savings' // 저축투자통장 (예전 — 열 때 정리로 닫고 배분은 저수지로, 새로 만들지 않아요)
  | 'allowance' // 용돈 (사람마다 · 개인 가계부)
  | 'other';

export interface Account {
  id: Id;
  name: string;
  role: AccountRole;
  openingBalance: Won;
  /** 시작 잔액 기준일. 이 날짜 이후(포함)의 기록만 잔액에 반영 */
  openingDate: ISODate;
  order: number;
  /**
   * 통장 주인 (사람별 수입통장). 표시 이름 — 아직 가계부에 들어오지 않은 사람도 이름만으로 둘 수 있다.
   * 빈 셀은 null (주인 없는 공용 통장)
   */
  ownerName: string | null;
  /** 주인 이메일 (선택). 빈 셀은 null */
  ownerEmail: string | null;
  deleted: boolean;
  /** 은행 이름 ('오늘 보낼 돈'에 보여요). 나중에 더한 칸이라 없을 수 있어요 */
  bank?: string;
  /** 계좌번호 ('오늘 보낼 돈'에서 복사해요). 나중에 더한 칸이라 없을 수 있어요 */
  accountNumber?: string;
  /**
   * 보낼 곳 (2026-11): 잔액을 관리하지 않고 월급에서 돈을 보내기만 하는 곳 (각자 생활비 · 용돈).
   * 이름 · 은행 · 계좌번호 · 주인만 쓰고, 통장 목록 · 잔액에는 안 보여요. 그 사람 생활비 기록을 묶는 이름표로 계속 써요
   */
  payee?: boolean;
  /**
   * 뱅크샐러드 자산현황에서 이 통장과 이은 통장 이름 (2026-12-09, 선택). 이으면 잔액을 마지막 자산현황 금액으로 보여요.
   * 나중에 더한 칸이라 없을 수 있어요 (없음 = 잇지 않음, 기록으로 계산한 잔액)
   */
  bankAsset?: string;
}

/**
 * 월배분 방식. fixed=정한 금액 보내기, remainder=나머지 전부 보내기 (PLAN 4-13).
 * remainder 는 그날 다른 배분이 다 나간 뒤 보내는 통장에 남은 돈을 모두 보낸다 (0 아래로는 보내지 않음).
 * auto 는 '필요한 만큼 (자동)': 생활비 통장으로 보내는 규칙만 (용돈은 매달 같은 금액). 그 배분이 채우는 기간([그날, 다음 배분일))의
 * 고정 결제(고정비 · 세부 항목 · 할부) + 생활비 항목 예산을 기록될 때 계산해 보낸다 (PLAN 4-15)
 */
export type RuleKind = 'fixed' | 'remainder' | 'auto';

/** 월배분: 매달 dayOfMonth 일에 from → to 로 amount 이체 (remainder 는 그날 남은 돈 전부) */
export interface AllocationRule {
  id: Id;
  fromAccountId: Id;
  toAccountId: Id;
  /** fixed 의 금액. remainder · auto 는 쓰지 않는다 (0) */
  amount: Won;
  dayOfMonth: number; // 1..31 (말일보다 크면 말일)
  startMonth: YearMonth;
  endMonth: YearMonth | null; // null = 계속
  /** 방식. 시트 빈 셀 · 없음 = 'fixed' (예전 시트의 배분은 모두 정한 금액) */
  kind?: RuleKind;
  /**
   * 금액 확인 필요 (용돈 배분 되돌리기에서 금액을 찾지 못해 고정비 합으로 넣었을 때). 시트 `확인필요` 칸 '예' / 빈 칸.
   * 금액을 확인하거나 고치면 지워요
   */
  needsReview?: boolean;
  /** 은행 자동이체로 보내는 배분 ('오늘 보낼 돈'에서 따로 보내지 않아요. 금액이 바뀌면 바꿔 달라고 알려요) */
  autoDebit?: boolean;
  deleted: boolean;
}

/**
 * 수입 계획 (PLAN 4-13): 누가 · 얼마를 · 매달 며칠에 · 어느 통장으로 받는지.
 * 함께 쓰는 월급통장 하나에 여러 사람의 월급이 들어오는 가계부에서 사람별 수입을 적는다.
 * 그날이 되면 수입 기록(income:<계획id>:<월>)이 자동으로 생긴다
 */
export interface IncomePlan {
  id: Id;
  /** 버는 사람 이름 (예: 민지) */
  personName: string;
  /** 버는 사람 이메일 (선택). 빈 셀은 null */
  personEmail: string | null;
  amount: Won;
  /** 받는 날 (매달 며칠, 1..31. 말일보다 크면 말일) */
  dayOfMonth: number;
  /** 받는 통장 (보통 함께 쓰는 월급통장) */
  accountId: Id;
  startMonth: YearMonth;
  endMonth: YearMonth | null;
  memo: string;
  deleted: boolean;
}

export type TransferKind = 'income' | 'transfer' | 'adjustment';
export type TransferStatus = 'done' | 'planned';

/**
 * 수입·이체·잔액 조정.
 * - income: fromAccountId=null, toAccountId=받는 통장
 * - transfer: 둘 다 채움
 * - adjustment: 늘리면 toAccountId 만, 줄이면 fromAccountId 만
 */
export interface Transfer {
  id: Id;
  date: ISODate;
  kind: TransferKind;
  fromAccountId: Id | null;
  toAccountId: Id | null;
  amount: Won; // 항상 양수
  status: TransferStatus;
  ruleId: Id | null; // 월배분 자동 이체면 규칙 id
  memo: string;
  author: string; // 이메일 (체험 모드는 'demo')
  createdAt: Timestamp;
  updatedAt: Timestamp;
  deleted: boolean;
  /** '오늘 보낼 돈'에서 [보냈어요]를 누른 시각 (배분 이체). 나중에 더한 칸이라 없을 수 있어요 */
  sentAt?: string;
}

/**
 * bill=일반 고정비, living=생활비 항목 예산(한 달 금액, 지출로 기록하지 않음), allowance=용돈,
 * installment=할부 (정해진 회차만큼 결제일에 자동 기록되고 마지막 회차 뒤 저절로 끝남, PLAN 4-10)
 */
export type FixedKind = 'bill' | 'living' | 'allowance' | 'installment';

/**
 * 생활비 항목을 쓰는 방식.
 * daily=하루에 나눠 쓰기 (하루 예산 = (남은 돈 + 오늘 쓴 돈) ÷ 남은 일수)
 * monthly=한 달 한도만 (이번 달 남은 돈만 본다)
 */
export type LivingSpread = 'daily' | 'monthly';

/**
 * 하루에 나눠 쓰는 생활비 항목의 '쓰는 날' (PLAN 4-1).
 * - days: 쓰는 요일 (0=일 … 6=토, 오름차순). null = 매일
 * - skipHolidays: 공휴일과 설정의 쉬는 날은 빼기
 * - perWeek: 주 N회 (1~7). 있으면 days · skipHolidays 대신 이번 주(월~일) 남은 횟수로 나눠요
 */
export interface LivingSchedule {
  days: number[] | null;
  skipHolidays: boolean;
  perWeek: number | null;
}

/**
 * 고정비의 세부 항목 (PLAN 4-15). 예: 회비 = 목장 4만 + 초원 3만 + 가족 9만.
 * 결제일에 살아 있는 항목(시작일 ≤ 결제일 ≤ 종료일)의 합이 그달 결제 금액이다
 */
export interface FixedSubItem {
  name: string;
  amount: Won;
  /** 이 항목이 붙는 첫날 (없으면 처음부터) */
  startDate?: ISODate | null;
  /** 이 항목이 빠지는 마지막 날 (없으면 계속) */
  endDate?: ISODate | null;
}

export interface FixedExpense {
  id: Id;
  name: string;
  amount: Won;
  accountId: Id; // 내는 사람의 생활비 통장
  /**
   * living 은 예산 항목을 정하는 카테고리. null 이면 예전 방식의 '생활비' 한 줄
   * (예산 없는 카테고리 지출과 카테고리 없는 지출이 모두 이 항목으로 들어간다)
   */
  categoryId: Id | null;
  dayOfMonth: number | null; // living 은 null
  kind: FixedKind;
  targetEmail: string | null; // allowance 의 받는 멤버
  /**
   * living 항목을 쓰는 방식. living 이 아니면 쓰지 않는다 (값은 'daily').
   * 시트 빈 셀은 'daily' (예전 시트의 생활비 한 줄도 지금처럼 하루에 나눠 쓴다)
   */
  spread: LivingSpread;
  /**
   * living · daily 만: 쓰는 요일 (0=일 … 6=토). 시트 '쓰는날' 빈 셀 · 없음 = 매일 (예전 계산과 같다)
   */
  useDays?: number[] | null;
  /** living · daily 만: 공휴일 · 쉬는 날 빼기. 시트 '공휴일빼기' 빈 셀 = 아니오 */
  skipHolidays?: boolean;
  /** living · daily 만: 주 N회 (1~7). 시트 '주N회' 빈 셀 = 없음 (쓰는 날로 나눠요) */
  perWeek?: number | null;
  startMonth: YearMonth;
  endMonth: YearMonth | null;
  /**
   * 할부(installment)만: 이 행 시작월의 회차 번호. 빈 셀(null · 없음)이면 1.
   * 한 할부는 id 가 '<할부id>' · '<할부id>@<월>' 인 행 여럿으로 나뉠 수 있다 (도중에 바꾸면 그달부터 새 행, 지난 행은 그대로)
   */
  installmentNo?: number | null;
  /** 할부만: 전체 회차 수 (예: 24). 빈 셀이면 종료월로 정한다 */
  installmentCount?: number | null;
  /** 메모 (선택, 예: 가져온 파일의 설명). 시트 빈 셀은 '' */
  memo?: string;
  /**
   * 고정비(bill · allowance)만: 정확한 시작일 (PLAN 4-15). 이날 이후(포함) 첫 결제일부터 결제한다.
   * 있으면 startMonth 는 첫 결제가 있는 달로 맞춘다. 시트 빈 셀 = 없음 (startMonth 만으로 셈)
   */
  startDate?: ISODate | null;
  /** 고정비만: 해지 · 만기일. 이날 이전(포함) 마지막 결제일까지 결제한다. 있으면 endMonth 는 마지막 결제가 있는 달 */
  endDate?: ISODate | null;
  /** 고정비만: 세부 항목. 있으면 결제 금액 = 그 결제일에 살아 있는 항목 합 (amount 는 보기용 합계) */
  subItems?: FixedSubItem[] | null;
  /**
   * living 만: '이 달만 다른 금액' 행 (PLAN 4-1). startMonth = endMonth = 그 달이고, 그달 같은 통장 · 같은 항목의
   * 평소 금액 대신 이 금액을 쓴다. 시트 '이달만' 빈 셀 = 아님 (예전 행은 모두 평소 행)
   */
  override?: boolean;
  deleted: boolean;
}

export type EventStatus = 'planned' | 'done' | 'canceled';
export type Repeat = 'none' | 'monthly' | 'yearly';

/** 이벤트 일정. 반복 일정은 완료 시 다음 회차 행을 새로 만든다. 예측은 planned 행의 반복을 기간 안에서 펼친다. */
export interface PlannedEvent {
  id: Id;
  date: ISODate;
  name: string;
  amount: Won; // 예상 금액
  accountId: Id; // 기본 이벤트통장
  categoryId: Id | null;
  status: EventStatus;
  repeat: Repeat;
  memo: string;
  author: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  deleted: boolean;
  /**
   * 음력 반복 (PLAN 4-3). 'MM-DD' = 음력 월-일, 매년 반복일 때만 봐요. 해마다 그해 음력 날짜를 양력으로 바꿔 회차를 만들어요.
   * 나중에 더한 열이라 빈 칸 = 양력 (없는 값)
   */
  lunar?: string;
}

export interface Expense {
  id: Id;
  date: ISODate;
  amount: Won;
  accountId: Id;
  categoryId: Id | null;
  memo: string;
  eventId: Id | null; // 이벤트 일정을 쓴 지출
  fixedExpenseId: Id | null; // 자동 기록된 고정 지출 (생활비 계산에서 제외)
  /**
   * 청구(돌려받기, PLAN 4-9): 개인 돈으로 낸 사람 이름. 비어 있으면(null · 없음) 통장에서 바로 나간 보통 지출.
   * 청구 지출은 accountId(함께 쓰는 통장)의 예산·일정에는 바로 잡히지만, 그 통장 잔액에서는 돌려줄 때
   * (이체 claim:<지출id>) 빠진다. 시트 빈 셀은 null
   */
  paidBy?: string | null;
  /** 청구: 낸 사람의 통장 (돌려받을 통장, 보통 그 사람 수입통장). 없으면 null — 잔액은 어느 통장에서도 빠지지 않는다 */
  claimAccountId?: Id | null;
  /** 청구: 돌려줄 날 (정산일). 빈 셀이면 지출 날짜 기준 다음 정산일로 본다 */
  claimDue?: ISODate | null;
  /**
   * 여행(PLAN 4-11)에 쓴 지출이면 여행 id. 통장은 실제로 나간 통장 그대로 (예전 기록은 저수지일 수도 있음).
   * 시트 빈 셀은 null
   */
  tripId?: Id | null;
  /** 여행 항목 (항공 · 숙박 …). 빈 셀은 null = 기타로 센다 */
  tripItem?: TripItem | null;
  /**
   * 예외 (평소 지출 아님, PLAN 4-2): 결혼식 축의금처럼 한 번뿐인 지출. '평소 쓰는 돈' · 예측 범위 · 매년 돌아오는 일 찾기에서 뺀다.
   * 잔액 · 다른 합계에는 그대로 쓴 돈으로 들어간다. 시트 '예외' 칸이 '예'이면 true, 빈 칸이면 없음(= 평소 지출)
   */
  excluded?: boolean;
  /** 뱅크샐러드 소분류 (식비 › 배달의 '배달'). 카테고리(대분류) 안의 갈래. 빈 칸 = 없음 */
  subcategory?: string;
  /** 청구를 매달 나눠서 돌려줄 때 (claimInstallments.ts): 몇 번째 몫인지 · 모두 몇 번. 빈 칸 = 나누지 않은 지출 */
  installmentNo?: number | null;
  installmentCount?: number | null;
  /** 청구: 저수지에서 빌려서 돌려주기로 적어 둔 것. 빈 칸 = 이벤트통장에서. 보낼 때 바꿀 수 있어요 */
  fromReservoir?: boolean;
  author: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  deleted: boolean;
}

/** 여행 항목 (세부 예산). 항공 · 숙박 · 교통 · 식비 · 투어 · 쇼핑 · 기타 */
export type TripItem = 'flight' | 'stay' | 'transport' | 'food' | 'tour' | 'shopping' | 'other';

/**
 * 여행 (PLAN 4-11). 여행 예산은 늘 이벤트통장에서 나간다.
 * 날짜가 다른 지출(몇 달 전 항공권, 여행 중 식비)을 tripId 로 묶는다. 쓰지 않은 남은 예산은 이벤트통장 예측에 들어간다
 */
export interface Trip {
  id: Id;
  name: string;
  startDate: ISODate;
  /** 끝나는 날 (시작일보다 앞이면 시작일로 본다) */
  endDate: ISODate;
  /** 총예산. 0 이면 항목 예산 합 */
  budget: Won;
  /** 항목별 예산 (선택). 없는 항목은 예산 없음 */
  items: Partial<Record<TripItem, Won>>;
  memo: string;
  author: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  deleted: boolean;
}

/**
 * allowance = 남은 돈을 주인 용돈 통장으로 (개인 지출용, 2026-11).
 * keep = 보낸 돈 없음 (2026-12): 남은 항목을 모두 안 넘겼거나, 일부는 넘기고 나머지는 안 넘긴 달. 안 넘긴 돈은 생활비 통장에 그대로 있어요
 */
export type MonthEndChoice = 'pending' | 'reservoir' | 'carryover' | 'allowance' | 'keep';

/** 월말 항목별 남은 돈. categoryId=null 은 예전 '생활비' 한 줄 또는 '기타(예산 없음)' 묶음 */
export interface MonthEndItem {
  categoryId: Id | null;
  leftover: Won; // 음수 가능 (넘긴 항목)
  /**
   * 생활비 통장 (사람별 생활비 통장, PLAN 4-14). 없으면(예전 기록) 첫 생활비 통장의 항목으로 본다
   */
  accountId?: Id | null;
}

/** 월말 처리. 월(month)이 키. */
export interface MonthEnd {
  month: YearMonth;
  /** 항목별 남은 돈의 합 */
  leftover: Won;
  choice: MonthEndChoice;
  decidedBy: string | null;
  decidedAt: Timestamp | null;
  /**
   * 항목별 남은 돈 (0 인 항목은 뺀다). 이월이면 같은 항목의 다음 달 예산에 더해진다.
   * null = 예전 기록 (항목 구분 없음) → 이월 금액 전체가 categoryId=null 묶음으로 간다
   */
  items: MonthEndItem[] | null;
  /**
   * 넘친 돈은 언제나 다음 달 같은 항목에서 빼요 (2026-11부터 고른 달). 이때 leftover 는 남은 항목(양수)만의 합이고,
   * 저수지 · 용돈으로 보내도 넘친 항목(음수)은 다음 달로 넘어가요. 예전 기록(없음)은 예전처럼 합계로 셈
   */
  overCarried?: boolean;
  /**
   * 저수지 · 용돈으로 보낸 달에도 다음 달로 넘긴 남은 항목 (월말에 그때그때 체크, 항목별 설정은 남기지 않음).
   * 이 항목들은 다음 달 같은 항목 예산에 더해지고, 나머지 남은 항목만 보낸다. 없거나 null = 넘긴 항목 없음 (예전 기록).
   * 이월(carryover)이면 모든 항목이 넘어가므로 쓰지 않는다. 그대로(keep)인 달도 넘긴 항목은 여기에 적는다
   */
  carried?: MonthEndItem[] | null;
  /**
   * 안 넘긴 남은 항목 (2026-12, 월말에 그때그때 고름): 보내지도 넘기지도 않고 생활비 통장에 그대로 둔 돈.
   * 다음 달 예산에 더하지 않고 이체도 없다. 보낸 돈 = 남은 항목 합 − 넘긴 항목 합 − 안 넘긴 항목 합.
   * 없거나 null = 안 넘긴 항목 없음 (예전 기록)
   */
  kept?: MonthEndItem[] | null;
  /**
   * 채운 넘친 항목 (2026-12, 월말에 그때그때 고름): 다음 달에서 빼지 않고 fillFrom(저수지 · 주인 용돈 통장)에서
   * 생활비 통장으로 이체해 메운 돈 (leftover 는 항목별처럼 음수). 없거나 null = 채운 항목 없음 (예전 기록)
   */
  filled?: MonthEndItem[] | null;
  /**
   * 안 뺀 넘친 항목 (2026-12): 다음 달에서 빼지도 채우지도 않아 생활비 통장에 마이너스로 남긴 돈 (음수).
   * 없거나 null = 안 뺀 항목 없음 (예전 기록 = 넘친 항목은 모두 다음 달에서 빼요)
   */
  overKept?: MonthEndItem[] | null;
  /** 채운 넘친 항목을 메운 곳 (filled 가 있을 때만). 없음 = 채운 항목 없음 */
  fillFrom?: MonthEndFillSource | null;
}

/** 넘친 항목을 채울 곳: 저수지 · 생활비 통장 주인의 용돈 통장 */
export type MonthEndFillSource = 'reservoir' | 'allowance';

export interface Category {
  id: Id;
  name: string;
  /** 아이콘 이름 (ui/icons 의 이름). 이모지는 쓰지 않는다 */
  icon: string;
  /** 이 카테고리를 고르면 자동 선택되는 통장 역할 */
  defaultAccountRole: AccountRole;
  order: number;
  deleted: boolean;
  /**
   * 숨김 (기록 창 · 사도 돼? 칩 · 고르는 목록에서 빠짐). 예전 기록의 이름과 예산 계산은 그대로.
   * 시트 '숨김' 빈 셀 = 보임 (예전 시트는 고칠 것 없음)
   */
  hidden?: boolean;
}

export interface Favorite {
  id: Id;
  name: string;
  amount: Won;
  categoryId: Id | null;
  accountId: Id | null;
  order: number;
  deleted: boolean;
}

/** 구글 드라이브 공유 권한 (PLAN 4-8). 공유 드라이브의 관리자 · 콘텐츠 관리자는 편집자로 본다 */
export type MemberRole = 'owner' | 'writer' | 'commenter' | 'reader';

export interface Member {
  email: string;
  /** 구글 프로필 이름 (공유 목록 · 로그인에서 저절로 채워져요). 비면 이메일 앞부분으로 불러요 */
  displayName: string;
  /**
   * 지금 구글 시트가 이 사람에게 공유돼 있는지. 빈 칸 · 없음 = 공유됨.
   * false = 공유가 풀린 사람: 사람 고르기에서 빠지고, 예전 기록의 이름은 그대로 읽혀요
   */
  shared?: boolean;
  /** 드라이브 권한 (공유 목록을 읽었을 때만). 모르면 null */
  role?: MemberRole | null;
}

export interface LedgerSettings {
  name: string;
  kind: LedgerKind;
  /** 개인 가계부일 때 용돈을 받는 공용 가계부 id */
  sharedLedgerId: Id | null;
  schemaVersion: number;
  createdAt: Timestamp;
  /**
   * 청구 정산일(매달 며칠). null · 없음 = 자동: 수입통장 → 이벤트통장 매달 배분의 이체일, 그것도 없으면 21일 (PLAN 4-9)
   */
  settleDay?: number | null;
  /** 쉬는 날 (회사 휴무 등, 'YYYY-MM-DD'). '공휴일 빼기' 항목은 이 날도 빼요. 설정 키 '쉬는날', 빈 값 = 없음 */
  daysOff?: ISODate[];
  /**
   * '매년 돌아오는 일' 제안 중 [괜찮아요]로 숨긴 것의 키 (yearly.ts 의 recurringKey). 설정 키 '숨긴매년제안', 빈 값 = 없음.
   * 가계부에 저장돼 함께 쓰는 사람에게도 다시 보이지 않아요
   */
  dismissedRecurring?: string[];
  /**
   * 예산 달별 보기 (작업정리 13): [전달 복사]로 준비한 다음 달 ('YYYY-MM'). 설정 키 '준비한달', 빈 값 = 준비 안 함.
   * 이번 달의 다음 달과 같을 때만 '준비됨'이에요 (달이 바뀌면 지난 값은 저절로 뜻이 없어져요)
   */
  preparedMonth?: YearMonth | null;
  /**
   * 엑셀 내역 올리기 (뱅크샐러드, PLAN 4-16): 카테고리 짝 · 지난번 올린 날 · 뺀 줄 · 늘 빼는 규칙. 설정 키 '엑셀가져오기' (JSON 한 칸).
   * 가계부에 저장해 함께 쓰는 사람도 같은 짝과 규칙을 써요. 빈 값 = 없음
   */
  bankImport?: BankImportPrefs;
  /** 청구를 돌려받을 계좌 (사람 이름 → '○○은행 123-456', 보내기 쉽게 적어 두는 글). 설정 키 '청구받는계좌' (JSON 한 칸), 빈 값 = 없음 */
  claimAccounts?: Record<string, string>;
  /** 엑셀 내역 올리기: 가게 이름 키 → 카테고리 id (줄마다 고친 카테고리를 기억, 설정 탭 '엑셀가게분류') */
  bankMerchants?: Record<string, Id>;
}

/** 엑셀 내역 올리기의 '늘 빼는 것' 규칙: 내용(가맹점)이 같거나, 대분류(또는 '대분류/소분류')가 같으면 빼요 */
export interface BankRule {
  kind: 'content' | 'category';
  value: string;
}

/** 엑셀 내역 올리기에서 기억하는 것 (설정 탭 '엑셀가져오기') */
export interface BankImportPrefs {
  /** 대분류(또는 '대분류/소분류') → 카테고리 id. '' = 카테고리 없이 */
  map: Record<string, Id | ''>;
  /** 지난번에 올린 내역의 마지막 날 (다음 올리기의 기본 기간 시작). 없으면 null */
  last: ISODate | null;
  /** 지난번에 뺀 줄의 가져오기 id (앞의 'imp:banksalad:' 는 빼고 저장). 최근 18개월만 */
  skipped: string[];
  /** 늘 빼는 것 */
  rules: BankRule[];
  /** 사람마다 마지막으로 올린 날 · 올린 내역의 기간 (키: '누가 썼나요'의 사람 키 — 멤버 이메일 또는 'acc:<통장id>') */
  uploads?: Record<string, BankUpload>;
}

/** 엑셀 내역을 마지막으로 올린 기록 (사람마다) */
export interface BankUpload {
  /** 올린 날 */
  at: ISODate;
  /** 올린 내역의 첫날 · 마지막 날 (기록한 줄이 없으면 null) */
  from: ISODate | null;
  to: ISODate | null;
}

/** 자산현황 탭의 구분 */
export type AssetGroup = '자산' | '부채' | '투자';

/**
 * 자산 · 대출 현황 한 줄 (PLAN 5장 '자산현황' 탭, 엑셀 내역 올리기에서 저장). id = asset:<기준일>:<구분>:<이름>[:n] —
 * 같은 기준일에 다시 올리면 덮어써요. 이름 · 금액 말고는 빈 칸일 수 있어요
 */
export interface AssetSnapshotRow {
  id: Id;
  /** 기준일 (내보낸 날) */
  date: ISODate;
  group: AssetGroup;
  /** 종류 (자유입출금 · 저축성 · 주식 · 신용대출 …) */
  kind: string;
  name: string;
  /** 금액 (자산: 잔액 · 투자: 평가금액 · 부채: 남은 돈). 양수 */
  amount: Won;
  /** 원금 (투자원금 · 대출원금). 모르면 null */
  principal: Won | null;
  /** 수익률 % (투자). 모르면 null */
  rate: number | null;
  /** 금리 % (대출). 모르면 null */
  interest: number | null;
  deleted: boolean;
}

export interface LedgerData {
  settings: LedgerSettings;
  accounts: Account[];
  rules: AllocationRule[];
  transfers: Transfer[];
  fixedExpenses: FixedExpense[];
  events: PlannedEvent[];
  expenses: Expense[];
  monthEnds: MonthEnd[];
  categories: Category[];
  favorites: Favorite[];
  members: Member[];
  /** 여행 (PLAN 4-11). 예전 시트에 탭이 없으면 빈 배열 */
  trips: Trip[];
  /** 수입 계획 (PLAN 4-13). 예전 시트에 탭이 없으면 빈 배열 */
  incomePlans: IncomePlan[];
  /** 달마다 남겨 둔 이벤트통장 예측 기록 (PLAN 4-2 · 5장 예측기록). 예전 시트에 탭이 없으면 빈 배열 */
  forecasts: ForecastSnapshot[];
  /** 자산 · 대출 현황 (엑셀 내역 올리기). 예전 시트 · 저장본에 없으면 없음(빈 배열로 봐요) */
  assets?: AssetSnapshotRow[];
  /** 한 달 예산표의 묶음 (생활비 · 이벤트 · 들어오는 돈 …). 예전 시트 · 저장본에 없으면 없음(빈 배열로 봐요) */
  budgetGroups?: BudgetGroup[];
  /** 한 달 예산표의 항목 줄 */
  budgetLines?: BudgetLine[];
  /** 예산표 [이체하기]의 '보냈어요' 체크 */
  budgetSent?: BudgetSent[];
}

/**
 * 한 달 예산표의 묶음 (노션 '자금 흐름' 대신, 2026-12). 통장 잔액은 계산하지 않아요 (PLAN 0장).
 * kind: out = 월급에서 보내는 곳 (이체일에 보내요) · in = 들어오는 돈 (월급)
 */
export interface BudgetGroup {
  id: Id;
  name: string;
  /** 이모지 한 글자 (없으면 빈 문자열) */
  icon: string;
  kind: 'out' | 'in';
  /** 매달 며칠에 보내는지. 월급(payer)을 골랐으면 그 월급날을 따라가고, 이 값은 월급날을 모를 때만 써요 */
  day: number;
  /** 어느 사람 월급에서 보내는지 (들어오는 돈 묶음의 그 사람 줄). 없으면 day 에 보내요 */
  payer?: string | null;
  /** 월급마다 보낼 돈을 빼고 남는 돈을 받는 묶음 (저수지). 이 묶음의 항목 금액은 합에 넣지 않아요 */
  remainder?: boolean;
  /** 저축 묶음인지 (true 저축 · false 지출 · 비어 있으면 이름으로: 저수지 · 투자 · 저축 · 적금 · 청약은 저축) */
  saving?: boolean | null;
  /** 받는 통장 (자유 글: '○○은행 계좌번호'). 키는 사람 이름 · '함께', 나누지 않는 묶음과 남는 돈은 '' */
  accounts?: Record<string, string>;
  order: number;
  deleted: boolean;
}

/** 예산표의 항목 한 줄. 이번 달만 바꾼 금액은 monthAmounts 에, 매달 바꾸면 그 달부터 새 줄로 이어요 (지난 달은 그대로) */
export interface BudgetLine {
  id: Id;
  groupId: Id;
  /** fixed = 고정비 · spend = 쓸 돈 */
  section: 'fixed' | 'spend';
  name: string;
  /** 누구 몫인지: 사람 이름 또는 '함께' */
  who: string;
  /** 나가는 날 (자유 글: '25일', '말일', '12/28') */
  due: string;
  /** 들어오는 돈 줄: 매달 며칠에 들어오는지 (월급날). 이 날에 그 사람 월급에서 보낼 돈이 모여요 */
  payDay?: number | null;
  memo: string;
  amount: Won;
  startMonth: YearMonth;
  endMonth: YearMonth | null;
  /** 얼마까지 줄일 수 있는지 (2026-12). 없으면 꼭 나가는 돈. 보여 주기만 하고 예산 금액은 바꾸지 않아요 */
  cutTo?: Won | null;
  /** 이번 달만 바꾼 금액 { '2026-12': 70000 } */
  monthAmounts: Record<YearMonth, Won>;
  order: number;
  deleted: boolean;
}

/** [이체하기]에서 '보냈어요' 체크. id = sent:<달>:<묶음 id>:<누구> */
export interface BudgetSent {
  id: Id;
  month: YearMonth;
  groupId: Id;
  who: string;
  amount: Won;
  sentAt: string | null;
  deleted: boolean;
}

/**
 * 예측 기록 한 줄 (PLAN 5장 '예측기록' 탭): recordedMonth 에 처음 연 날 본 targetMonth 의 달 말 예상 잔액.
 * (기록한달, 대상달) 마다 한 줄, id = forecast:<기록한달>:<대상달>. 처음 쓴 것이 그달 기록이에요 (덮어쓰지 않아요)
 */
export interface ForecastSnapshot {
  id: Id;
  recordedMonth: YearMonth;
  targetMonth: YearMonth;
  /** 보통 쓰면 달 말 예상 잔액 */
  expected: Won;
  /** 아끼면 달 말 잔액 (범위가 없으면 null) */
  low: Won | null;
  /** 많이 쓰면 달 말 잔액 (범위가 없으면 null) */
  high: Won | null;
  /** 그달 들어올 돈 예상 (적립 · 옮겨 올 돈 · 수입). 나중에 더한 열이라 빈 칸이면 null */
  inflow: Won | null;
  /** 그달 나갈 돈 예상 (일정 · 여행 · 할부 · 평소 쓰는 돈 · 돌려주기 · 옮겨 갈 돈 …). 빈 칸이면 null */
  outflow: Won | null;
  /** 기록한 시각 (빈 칸이면 null) */
  recordedAt: Timestamp | null;
  deleted: boolean;
}

/* ---------- 계산 결과 타입 ---------- */

/** 생활비 항목 하나의 이번 달 상태 (PLAN 4-1) */
export interface LivingItem {
  /** 예산 항목 카테고리. null = 예전 '생활비' 한 줄 또는 '기타(예산 없음)' 묶음 */
  categoryId: Id | null;
  /** 이 항목의 생활비 통장 (사람별 생활비 통장이면 그 사람 통장) */
  accountId?: Id | null;
  /** 생활비 통장이 여럿일 때 합친 상태에서만: 통장 주인 이름 (예: 민지) */
  owner?: string | null;
  name: string;
  /** UI 키트 Icon 이름 */
  icon: string;
  spread: LivingSpread;
  /** 이번 달 예산 행 합 (이월 빼고) */
  base: Won;
  /** base + 지난달 이월 */
  monthBudget: Won;
  carryIn: Won;
  spent: Won;
  spentToday: Won;
  remaining: Won; // monthBudget - spent (음수 가능)
  /** daily 항목만. monthly 는 null */
  dailyBudget: Won | null;
  /** daily 항목만 (dailyBudget - spentToday, 음수 가능). monthly 는 null */
  todayAvailable: Won | null;
  /** 예산 행 없이 지출·이월만 있는 '기타(예산 없음)' 묶음 */
  unbudgeted: boolean;
  /** 하루에 나눠 쓰기로 정한 항목의 쓰는 날 (매일이 아닐 때만) */
  schedule?: LivingSchedule;
  /**
   * 쓰는 날(요일 · 공휴일 빼기) 항목만: 오늘이 쓰는 날인지 · 오늘 포함 남은 쓰는 날 수 · 내일부터 남은 쓰는 날 수 ·
   * 쉬는 날이면 다음 쓰는 날과 그날 하루 예산
   */
  useDay?: { today: boolean; daysLeft: number; daysAfterToday: number; next: { date: ISODate; amount: Won } | null };
  /** 주 N회 항목만 */
  weekly?: LivingWeekly;
  /** 쓰는 날 · 횟수가 이번 달에 더 없어 한 달 한도만처럼 보는 항목 (spread 는 'monthly' 로 바뀐다) */
  noDaysLeft?: boolean;
}

/** 주 N회 항목의 이번 주 · 이번 달 횟수 (PLAN 4-1) */
export interface LivingWeekly {
  perWeek: number;
  /** 이번 주(월~일, 이번 달 안) 쓴 날 수 (오늘 포함) */
  usedThisWeek: number;
  /** 오늘 이미 썼는지 */
  usedToday: boolean;
  /** 이번 주 남은 횟수 (오늘 쓴 것은 뺀 뒤) */
  leftThisWeek: number;
  /** 이번 달 남은 횟수 (오늘 쓴 것은 오늘 몫으로 하나 센다) */
  usesLeft: number;
  /** 한 번에 쓸 돈 (100원 내림, 0 아래면 0) */
  perUse: Won;
  /** 이번 주 쓸 돈 (이번 주 쓴 돈 포함, 이번 주 몫 횟수만큼) */
  weekBudget: Won;
  /** 이번 주 남은 돈 = weekBudget − 이번 주 쓴 돈 (횟수를 다 써도 보여요, 음수 = 넘음) */
  weekLeft: Won;
}

export interface LivingStatus {
  month: YearMonth;
  /** 이번 달 생활비 전체 = 항목 monthBudget 합 */
  monthBudget: Won;
  carryIn: Won;
  spent: Won; // 이번 달 생활비 지출 합 (오늘 포함)
  spentToday: Won;
  remaining: Won; // monthBudget - spent (음수 가능) = 항목 remaining 합
  daysLeft: number; // 오늘 포함 말일까지
  /** daily 항목의 dailyBudget 합 */
  dailyBudget: Won;
  /** daily 항목의 todayAvailable 합 — 홈의 큰 숫자 (음수 가능) */
  todayAvailable: Won;
  /** 생활비 지출이 나가는 통장 id (없으면 null) */
  livingAccountId: Id | null;
  /** 항목별 상태. 카테고리 순서, categoryId=null 묶음은 맨 뒤 */
  items: LivingItem[];
}

/** 아직 고르지 않은 월말 처리 (항목별 남은 돈 포함) */
export interface PendingMonthEnd {
  month: YearMonth;
  /** 남은 항목(양수)만의 합. 이 돈의 갈 곳을 골라요 */
  leftover: Won;
  /** 넘친 항목(음수)의 합 (0 이하). 항목마다 다음 달에서 빼기 · 채우기 · 안 빼기를 골라요 (처음엔 빼기) */
  over: Won;
  items: (MonthEndItem & { name: string; icon: string })[];
}

export interface ProjectionMonth {
  month: YearMonth;
  startBalance: Won;
  contributions: Won; // 아직 반영 안 된 월배분 적립
  transfersIn: Won; // 예정 이체(planned) + 오늘 뒤 날짜로 기록한 이체 들어옴
  transfersOut: Won; // 예정 이체(planned) + 오늘 뒤 날짜로 기록한 이체 나감
  planned: Won; // 그달 예정 일정 합 (반복 펼침 포함)
  /** 평소 쓰는 돈: 등록하지 않은 채 늘 나가는 돈 추정 (이벤트통장만, PLAN 4-2). 기록이 없으면 0 */
  usual: Won;
  /** 평소 쓰는 돈의 근거 (usual > 0 일 때): lastYear = 작년 같은 달 기록 30% + 최근 12개월 평균 70%, recent = 최근 12개월 평균 */
  usualBasis?: 'lastYear' | 'recent';
  extra: Won; // 가정 지출 (사도 돼? 판단용)
  /** 오늘 뒤 날짜로 이미 기록한 지출 (0 이면 생략) */
  scheduledSpending?: Won;
  /** 그달 돌려줄 청구 (아직 안 돌려준 개인 돈 지출, 정산일 기준. 지난 정산일은 이번 달). 0 이면 생략 */
  claims?: Won;
  /** claims 의 한 건씩 (쓴 날 · 낸 사람). 합은 claims 와 같아요 */
  claimList?: { expenseId: Id; payer: string; amount: Won; spentDate: ISODate }[];
  /** 그달 이 통장에서 나갈 할부 (아직 자동 기록되지 않은 회차). 0 이면 생략 */
  installments?: Won;
  /** 그달 여행의 남은 예산 (이벤트통장만, 여행 날짜의 달에 나눔). 0 이면 생략 */
  trips?: Won;
  /** 그달 이 통장으로 들어올 수입 계획 (아직 기록되지 않은 것). 0 이면 생략 */
  income?: Won;
  /** 그달 여행별 남은 예산 (trips 가 있을 때) */
  tripList?: { id: Id; name: string; amount: Won }[];
  endBalance: Won;
  events: { id: Id; name: string; date: ISODate; amount: Won }[];
}

export interface Shortage {
  month: YearMonth;
  amount: Won; // 모자라는 금액 (양수)
}

/** 예측 한 달의 범위 (평소 쓰는 돈이 적을 때 · 많을 때) */
export interface ProjectionRangeMonth {
  month: YearMonth;
  /** 아끼면: 평소 쓰는 돈 − 아래 폭 (0 아래로는 안 내려감) */
  usualLow: Won;
  /** 많이 쓰면: 평소 쓰는 돈 + 위 폭 */
  usualHigh: Won;
  /** 아끼면 달 말 예상 잔액 (가장 좋은 경우) */
  endLow: Won;
  /** 많이 쓰면 달 말 예상 잔액 (가장 나쁜 경우) */
  endHigh: Won;
}

/**
 * 예측 범위 (PLAN 4-2). 다 지난 기록 달(최근 24개월)의 달별 평소 지출 합으로 폭을 정한다.
 * percentile = 6개월 이상: 아래 폭 = 중앙값 − P25, 위 폭 = P75 − 중앙값. stddev = 2~5개월: 폭 = 표준편차(모집단, k=1).
 * none = 1개월 이하: 폭 0 (범위가 보통 선과 같다)
 */
export interface ProjectionRange {
  method: 'percentile' | 'stddev' | 'none';
  /** 폭을 정하는 데 쓴 달 수 */
  points: number;
  spreadLow: Won;
  spreadHigh: Won;
  months: ProjectionRangeMonth[];
  /** 많이 쓰면 모자라는 달 (endHigh < 0) */
  highShortages: Shortage[];
}

export interface EventProjection {
  accountId: Id | null;
  currentBalance: Won;
  monthlyContribution: Won;
  months: ProjectionMonth[];
  shortages: Shortage[];
  /** 아끼면 · 많이 쓰면 범위 (이벤트통장이 있을 때) */
  range?: ProjectionRange;
}

export interface ShortageFix {
  /** ① 지금부터 매달 적립액 늘리기 */
  increaseMonthly: { amount: Won; fromMonth: YearMonth; toMonth: YearMonth; times: number } | null;
  /** ② 그달에 저수지에서 옮기기 */
  fromReservoir: { month: YearMonth; amount: Won; reservoirAccountId: Id; reservoirProjected: Won } | null;
}

export type Signal = 'ok' | 'warn' | 'bad';

export interface Verdict {
  signal: Signal;
  title: string; // '괜찮아요' | '가능하지만' | '비추천'
  message: string;
  details: { label: string; value: string }[];
  when: string | null; // "언제 살 수 있어?" 안내
  /** 이벤트통장 기준일 때 산 뒤 예측 */
  projectionAfter: EventProjection | null;
}

export interface AutoRecords {
  transfers: Transfer[];
  expenses: Expense[];
}

/** 아직 돌려주지 않은 청구 하나 (PLAN 4-9) */
export interface PendingClaim {
  expense: Expense;
  /** 낸 사람 이름 */
  payer: string;
  amount: Won;
  /** 돌려주는 통장 (지출의 통장) */
  accountId: Id;
  /** 돌려받을 통장 (없으면 null) */
  claimAccountId: Id | null;
  /** 돌려줄 날 */
  due: ISODate;
  /** 정산일이 오늘이거나 지났는지 */
  dueNow: boolean;
}

export interface ClaimSummary {
  /** 돌려받을 돈 합 */
  total: Won;
  /** 사람별 합 (많은 순) */
  byPayer: { name: string; amount: Won }[];
  /** 가장 이른 정산일 (없으면 null) */
  nextDue: ISODate | null;
  /** 오늘 돌려줄 청구 (정산일이 오늘이거나 지남), 정산일 순 */
  dueNow: PendingClaim[];
  /** 아직 안 돌려준 청구 모두, 정산일 순 */
  pending: PendingClaim[];
}

/** 할부 한 회차 (PLAN 4-10) */
export interface InstallmentPayment {
  month: YearMonth;
  /** 결제일 (말일보다 크면 말일) */
  date: ISODate;
  /** 회차 번호 (1부터) */
  number: number;
  amount: Won;
  /** 이 회차를 기록하는 고정지출 행 id */
  rowId: Id;
  accountId: Id;
  /** 결제일이 오늘이거나 지났는지 (낸 회차) */
  paid: boolean;
}

/** 할부 하나의 상태 (행 여럿을 묶은 것) */
export interface InstallmentPlan {
  /** 할부 id (첫 행 id. 나뉜 행은 '<할부id>@<월>') */
  id: Id;
  name: string;
  /** 다음 회차(끝났으면 마지막 회차) 행의 통장 · 카테고리 · 결제일 */
  accountId: Id;
  categoryId: Id | null;
  dayOfMonth: number;
  /** 이 할부의 행 (지우지 않은 것, 시작월 순) */
  rows: FixedExpense[];
  /** 기록하는 회차 (앞서 낸 회차는 빠짐) */
  payments: InstallmentPayment[];
  /** 1회차의 달 (앞서 낸 회차까지 거슬러 올라간 달) */
  firstMonth: YearMonth;
  /** 전체 회차 수 */
  count: number;
  /** 낸 회차 수 (앞서 낸 회차 포함) */
  paidCount: number;
  remainingCount: number;
  /** 남은 회차 금액 합 */
  remainingAmount: Won;
  /** 다음 회차 (없으면 null = 다 냄) */
  next: InstallmentPayment | null;
  /** 마지막 회차 (첫 회차 전에 그만뒀으면 null) */
  last: InstallmentPayment | null;
  /** 마지막으로 회차가 있는 달 (회차가 하나도 없으면 첫 행 시작월의 앞 달) */
  endMonth: YearMonth;
  /** 다음 회차 금액 (끝났으면 마지막 회차 금액) */
  monthly: Won;
  ended: boolean;
}

/** "사도 돼?"의 할부 안내 (큰 금액일 때) */
export interface InstallmentHint {
  months: number;
  /** 매달 금액 (원 단위 내림, 나머지는 첫 회차에) */
  monthly: Won;
  /** 첫 회차 달 (다음 달) */
  firstMonth: YearMonth;
  fits: boolean;
  message: string;
}

/** 여행 항목 하나의 상태 */
export interface TripItemStatus {
  item: TripItem;
  /** 항목 예산 (없으면 null) */
  budget: Won | null;
  spent: Won;
  /** budget − spent (예산 없으면 null, 음수 가능) */
  remaining: Won | null;
}

/** 여행 하나의 상태 (PLAN 4-11) */
export interface TripStatus {
  trip: Trip;
  /** 총예산 (0 이면 항목 예산 합) */
  budget: Won;
  /** 이 여행에 묶은 지출 합 (통장 상관없이, 지운 것 제외) */
  spent: Won;
  /** budget − spent (음수 가능 = 넘음) */
  remaining: Won;
  /** 이벤트통장이 아닌 통장(예: 저수지)에서 나간 돈 */
  spentElsewhere: Won;
  /** 예산이 있거나 쓴 돈이 있는 항목 (항목 순서) */
  items: TripItemStatus[];
  /** 항목 예산 합 */
  itemBudgetTotal: Won;
  /** 묶은 지출 (날짜순) */
  expenses: Expense[];
  phase: 'upcoming' | 'ongoing' | 'past';
  /** 시작까지 남은 날 (upcoming 만, 아니면 null) */
  daysUntil: number | null;
  /** 이벤트통장 예측에 넣는 남은 예산 (달별). 끝난 여행 · 남은 예산 0 은 빈 배열 */
  projected: { month: YearMonth; amount: Won }[];
}
