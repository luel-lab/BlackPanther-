
export enum GameType {
  JETX = 'JETX',
  KENO = 'KENO',
  MINES = 'MINES',
  COLOR_SPIN = 'COLOR_SPIN'
}

export enum PaymentMethod {
  CBE = 'CBE Birr',
  TELEBIRR = 'Telebirr',
  MPESA = 'M-Pesa',
  KACHA = 'Kacha'
}

export enum TransactionStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED'
}

export interface User {
  id: string;
  username: string;
  phone?: string;
  email?: string;
  realBalance: number;
  demoBalance: number;
  isDemo: boolean;
  isAdmin: boolean;
  isVerified: boolean;
  totalDeposited: number;
  wageredAmount: number;
}

export interface Transaction {
  id: string;
  userId: string;
  username: string;
  amount: number;
  method: PaymentMethod;
  type: 'DEPOSIT' | 'WITHDRAWAL';
  status: TransactionStatus;
  proofUrl?: string;
  createdAt: number;
}

export interface BetRecord {
  id: string;
  game: GameType;
  amount: number;
  multiplier: number;
  payout: number;
  isWin: boolean;
  mode: 'REAL' | 'DEMO';
  timestamp: number;
}
