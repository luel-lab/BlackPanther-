
import React, { useState, useCallback, useEffect } from 'react';
import { GameType, User, Transaction, TransactionStatus, PaymentMethod, BetRecord } from './types';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import GameNavbar from './components/GameNavbar';
import WalletModal from './components/WalletModal';
import AdminDashboard from './components/AdminDashboard';
import AuthView from './components/AuthView';
import JetX from './games/JetX';
import Keno from './games/Keno';
import Mines from './games/Mines';
import ColorSpin from './games/ColorSpin';
import { 
  realtime,
  fetchProfile, 
  auth, 
  updateBalance, 
  logBet, 
  fetchTransactionsLocal, 
  submitTransactionLocal,
  updateTransactionStatusLocal,
  getJackpotBalance,
  updateJackpotBalance,
  resetJackpot,
  getSystemConfig
} from './lib/supabase';

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [activeGame, setActiveGame] = useState<GameType | null>(null);
  const [showWallet, setShowWallet] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [betHistory, setBetHistory] = useState<BetRecord[]>([]);
  const [syncStatus, setSyncStatus] = useState<'CONNECTED' | 'SYNCING' | 'OFFLINE'>('CONNECTED');
  const [jackpotAmount, setJackpotAmount] = useState(0);
  const [showJackpotWin, setShowJackpotWin] = useState<{ amount: number } | null>(null);
  const [liveWins, setLiveWins] = useState<{username: string, game: string, payout: number, id: number}[]>([]);

  const loadTransactions = useCallback(async (userId: string, isAdmin: boolean = false) => {
    const txData = await fetchTransactionsLocal(isAdmin ? undefined : userId);
    setTransactions(txData.map((t: any) => ({
      id: t.id,
      userId: t.user_id,
      username: t.username || 'Operative',
      amount: Number(t.amount),
      method: t.method as PaymentMethod,
      type: t.type as 'DEPOSIT' | 'WITHDRAWAL',
      status: t.status as TransactionStatus,
      proofUrl: t.proof_url,
      createdAt: new Date(t.created_at).getTime()
    })));
  }, []);

  const handleAuthenticated = useCallback(async (userId: string) => {
    try {
      const profile = await fetchProfile(userId);
      setUser(profile);
      setIsAuthenticated(true);
      await loadTransactions(userId, profile.isAdmin);
      
      // Initialize system stats
      const jackpot = await getJackpotBalance();
      setJackpotAmount(jackpot);

      if (profile.isAdmin) setShowAdmin(true);
    } catch (e) {
      console.error("Auth hydration failed:", e);
      auth.signOut();
    }
  }, [loadTransactions]);

  // Handle session on mount
  useEffect(() => {
    const sessionId = auth.getSession();
    if (sessionId) {
      handleAuthenticated(sessionId);
    }
  }, [handleAuthenticated]);

  // Realtime Subscriptions
  useEffect(() => {
    const unsubJackpot = realtime.subscribe('JACKPOT_UPDATE', (val) => {
      setJackpotAmount(val);
      setSyncStatus('SYNCING');
      setTimeout(() => setSyncStatus('CONNECTED'), 500);
    });

    const unsubGlobalWin = realtime.subscribe('GLOBAL_WIN', (win) => {
      setLiveWins(prev => [{...win, id: Date.now()}, ...prev].slice(0, 3));
      setTimeout(() => {
        setLiveWins(prev => prev.filter(w => w.id !== win.id));
      }, 5000);
    });

    const unsubTx = realtime.subscribe('TRANSACTION_UPDATE', () => {
      if (user) loadTransactions(user.id, user.isAdmin);
    });

    return () => { unsubJackpot(); unsubGlobalWin(); unsubTx(); };
  }, [user, loadTransactions]);

  useEffect(() => {
    if (!user || !isAuthenticated) return;
    const unsubBalance = realtime.subscribe('BALANCE_UPDATE', (newProfile) => {
      if (newProfile.id === user.id) {
        setUser(prev => prev ? ({ ...prev, ...newProfile }) : null);
        setSyncStatus('SYNCING');
        setTimeout(() => setSyncStatus('CONNECTED'), 800);
      }
    });
    return () => unsubBalance();
  }, [user?.id, isAuthenticated]);

  const handleSignOut = async () => {
    await auth.signOut();
    setIsAuthenticated(false);
    setUser(null);
    setActiveGame(null);
    setShowAdmin(false);
  };

  const handleGameOutcome = useCallback(async (game: GameType, amount: number, multiplier: number, payout: number, hits?: number) => {
    if (!user) return;
    const isWin = payout > 0;
    const isDemo = user.isDemo;
    let finalPayout = payout;

    if (!isDemo) {
      const config = await getSystemConfig();
      await updateJackpotBalance(amount * (config.jackpotContribution || 0.005));

      let wonJackpot = false;
      if (game === GameType.JETX && multiplier >= 100 && Math.random() < 0.02) wonJackpot = true;
      if (game === GameType.KENO && hits === 10) wonJackpot = true;
      if (game === GameType.MINES && hits === 20) wonJackpot = true;
      if (game === GameType.COLOR_SPIN && multiplier === 40) wonJackpot = true;

      if (wonJackpot) {
        const winAmount = await getJackpotBalance();
        finalPayout += winAmount;
        setShowJackpotWin({ amount: winAmount });
        await resetJackpot();
        setTimeout(() => setShowJackpotWin(null), 8000);
      }
    }

    const currentBal = isDemo ? user.demoBalance : user.realBalance;
    const newBal = Number(currentBal) - Number(amount) + Number(finalPayout);

    await updateBalance(user.id, newBal, isDemo);
    if (!isDemo) {
      await logBet(user.id, game, amount, multiplier, finalPayout, isWin);
    }

    const newRecord: BetRecord = {
      id: `bet-${Date.now()}`,
      game,
      amount,
      multiplier,
      payout: finalPayout,
      isWin,
      mode: isDemo ? 'DEMO' : 'REAL',
      timestamp: Date.now()
    };
    setBetHistory(prev => [newRecord, ...prev].slice(0, 50));
  }, [user]);

  const handleDeposit = async (amount: number, method: PaymentMethod, proofBase64: string) => {
    if (!user) return;
    await submitTransactionLocal(user.id, amount, method, 'DEPOSIT', proofBase64);
  };

  const handleWithdrawal = async (amount: number, method: PaymentMethod) => {
    if (!user) return;
    const turnoverRequired = user.totalDeposited * 0.9;
    if (user.wageredAmount < turnoverRequired || amount > user.realBalance) return;

    const newBal = Number(user.realBalance) - Number(amount);
    await updateBalance(user.id, newBal, false);
    await submitTransactionLocal(user.id, amount, method, 'WITHDRAWAL');
  };

  const handleApproveTx = async (txId: string) => {
    await updateTransactionStatusLocal(txId, TransactionStatus.APPROVED);
  };

  const handleRejectTx = async (txId: string) => {
    await updateTransactionStatusLocal(txId, TransactionStatus.REJECTED);
  };

  const toggleMode = () => {
    if (!user) return;
    if (!user.isVerified && user.isDemo) {
      setShowWallet(true);
      return;
    }
    // We don't update the DB for mode switching, just local UI state for speed
    // and then the game outcome logic handles which balance to deduct from.
    setUser(prev => prev ? ({ ...prev, isDemo: !prev.isDemo }) : null);
  };

  if (!isAuthenticated) return <AuthView onAuthenticated={handleAuthenticated} />;

  const hasPendingDeposit = transactions.some(t => t.userId === user?.id && t.type === 'DEPOSIT' && t.status === TransactionStatus.PENDING);

  return (
    <div className="flex flex-col md:flex-row h-screen bg-[#06080a] text-white overflow-hidden">
      {/* Realtime Win Notifications */}
      <div className="fixed bottom-6 right-6 z-[150] flex flex-col gap-3 pointer-events-none">
        {liveWins.map(win => (
          <div key={win.id} className="bg-[#1a1d23]/95 backdrop-blur-xl border border-emerald-500/30 p-4 rounded-2xl shadow-2xl flex items-center gap-4 animate-in slide-in-from-right duration-500 pointer-events-auto">
             <div className="w-10 h-10 rounded-full bg-emerald-500 flex items-center justify-center text-black"><i className="fa-solid fa-bolt"></i></div>
             <div>
               <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">{win.username} JUST WON</p>
               <p className="text-sm font-black text-emerald-400">{win.payout.toLocaleString()} ETB <span className="text-[10px] text-gray-400">on {win.game}</span></p>
             </div>
          </div>
        ))}
      </div>

      {showJackpotWin && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-xl animate-in fade-in zoom-in duration-500">
           <div className="text-center space-y-8 p-12 bg-gradient-to-b from-yellow-500/20 to-transparent rounded-[3rem] border border-yellow-500/30 shadow-[0_0_100px_rgba(234,179,8,0.3)]">
              <div className="w-32 h-32 bg-yellow-500 rounded-full mx-auto flex items-center justify-center shadow-[0_0_50px_rgba(234,179,8,0.8)] animate-bounce"><i className="fa-solid fa-trophy text-6xl text-black"></i></div>
              <div>
                <h1 className="text-6xl font-black italic uppercase tracking-tighter text-yellow-500">JACKPOT!</h1>
                <p className="text-gray-400 font-black uppercase tracking-[0.4em] mt-2">The Legend has been Unlocked</p>
              </div>
              <div className="text-7xl font-black text-white tabular-nums">{showJackpotWin.amount.toLocaleString()} <span className="text-2xl text-yellow-500">ETB</span></div>
              <button onClick={() => setShowJackpotWin(null)} className="px-10 py-4 bg-white text-black font-black rounded-2xl uppercase tracking-widest text-xs">Claim Rewards</button>
           </div>
        </div>
      )}

      {!isMaximized && (
        <Sidebar user={user} activeGame={activeGame} showAdmin={showAdmin} setActiveGame={(g) => { setActiveGame(g); setShowAdmin(false); }} setShowAdmin={setShowAdmin} onSignOut={handleSignOut} />
      )}
      
      <div className="flex-1 flex flex-col relative overflow-hidden bg-[#06080a]">
        {!isMaximized && (
          <Header user={user!} syncStatus={syncStatus} hasPendingDeposit={hasPendingDeposit} toggleMode={toggleMode} onOpenWallet={() => setShowWallet(true)} onToggleAdmin={() => { if (user?.isAdmin) setShowAdmin(!showAdmin); }} jackpotAmount={jackpotAmount} />
        )}
        
        {!showAdmin && !isMaximized && <GameNavbar activeGame={activeGame} setActiveGame={(g) => setActiveGame(g)} />}
        
        <main className={`flex-1 overflow-hidden relative flex flex-col items-center ${isMaximized ? 'justify-start' : 'justify-center p-4'}`}>
          {showAdmin ? (
            <AdminDashboard transactions={transactions} betHistory={betHistory} onApprove={handleApproveTx} onReject={handleRejectTx} refreshTransactions={() => user && loadTransactions(user.id, user.isAdmin)} />
          ) : (
            activeGame ? (
              <div className={`transition-all duration-300 flex flex-col ${isMaximized ? 'w-full h-full' : 'w-full max-w-5xl h-[80vh] shadow-2xl relative'}`}>
                <div className="w-full h-10 bg-[#14171c] border-b border-white/5 rounded-t-2xl flex items-center justify-between px-4">
                  <span className="text-[10px] font-black uppercase text-gray-500 tracking-widest">{activeGame} LIVE SECURE</span>
                  <div className="flex gap-4">
                    <button onClick={() => setIsMaximized(!isMaximized)} className="text-gray-500 hover:text-white"><i className={`fa-solid ${isMaximized ? 'fa-compress' : 'fa-expand'}`}></i></button>
                    <button onClick={() => setActiveGame(null)} className="text-gray-500 hover:text-red-500"><i className="fa-solid fa-xmark"></i></button>
                  </div>
                </div>
                <div className="flex-1 bg-black rounded-b-2xl overflow-hidden">
                  {activeGame === GameType.JETX && <JetX user={user!} onGameOutcome={handleGameOutcome} />}
                  {activeGame === GameType.KENO && <Keno user={user!} onGameOutcome={handleGameOutcome} />}
                  {activeGame === GameType.MINES && <Mines user={user!} onGameOutcome={handleGameOutcome} />}
                  {activeGame === GameType.COLOR_SPIN && <ColorSpin user={user!} onGameOutcome={handleGameOutcome} />}
                </div>
              </div>
            ) : (
              <div className="w-full max-w-6xl mx-auto space-y-8 animate-in fade-in duration-1000">
                <div className="relative group cursor-pointer" onClick={() => setActiveGame(GameType.JETX)}>
                  <div className="absolute inset-0 bg-yellow-500/10 blur-[120px] rounded-full"></div>
                  <div className="bg-[#14171c]/60 backdrop-blur-2xl border border-yellow-500/20 rounded-[3rem] p-10 md:p-16 text-center relative overflow-hidden shadow-2xl">
                    <div className="inline-flex items-center gap-4 bg-yellow-500/10 border border-yellow-500/20 px-6 py-2 rounded-full mb-8">
                       <i className="fa-solid fa-crown text-yellow-500 text-sm animate-pulse"></i>
                       <span className="text-[10px] font-black uppercase text-yellow-500 tracking-[0.3em]">Global Progressive Jackpot</span>
                    </div>
                    <h2 className="text-6xl md:text-9xl font-black italic tracking-tighter uppercase mb-2 text-white tabular-nums">{jackpotAmount.toLocaleString()} <span className="text-2xl md:text-4xl text-yellow-500 align-top ml-2">ETB</span></h2>
                    <p className="text-gray-500 uppercase tracking-[0.5em] text-[10px] md:text-xs font-black">Real-time Network Accumulation</p>
                    <div className="mt-12 flex flex-col md:flex-row items-center justify-center gap-6">
                       <button onClick={() => setActiveGame(GameType.JETX)} className="px-10 py-5 bg-emerald-500 text-black font-black rounded-2xl uppercase tracking-widest text-xs shadow-xl shadow-emerald-500/20">Win with JetX</button>
                       <button onClick={() => setActiveGame(GameType.KENO)} className="px-10 py-5 bg-white/5 border border-white/10 text-white font-black rounded-2xl uppercase tracking-widest text-xs">10/10 Keno Prize</button>
                    </div>
                  </div>
                </div>
              </div>
            )
          )}
        </main>

        <WalletModal isOpen={showWallet} user={user!} onClose={() => setShowWallet(false)} onSubmitDeposit={handleDeposit} onSubmitWithdrawal={handleWithdrawal} transactions={transactions.filter(t => t.userId === user?.id)} />
      </div>
    </div>
  );
};

export default App;
