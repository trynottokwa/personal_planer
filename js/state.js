import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import { getFirestore, doc, setDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyDOI44H9dgG68D4V9XKcZZbNcV4OTEJzws",
    authDomain: "myfinanceplanner-3281e.firebaseapp.com",
    projectId: "myfinanceplanner-3281e",
    storageBucket: "myfinanceplanner-3281e.firebasestorage.app",
    messagingSenderId: "916823507546",
    appId: "1:916823507546:web:9c71858e0793a233e1ce63"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const defaultState = {
    categories: [
        { id: 'cat_shift', name: 'Робоча зміна', color: '#34d399' },
        { id: 'cat_sport', name: 'Тренування / Зал', color: '#818cf8' },
        { id: 'cat_beauty', name: 'Краса / Догляд', color: '#f472b6' },
        { id: 'cat_bills', name: 'Обов’язкові платежі', color: '#fbbf24' },
        { id: 'cat_food', name: 'Їжа та напої', color: '#fb923c' },
        { id: 'cat_other', name: 'Інше / Особисте', color: '#38bdf8' }
    ],
    initialBalances: { card: 0, cash: 0, savings: 0 },
    transactions: [],
    bills: [],
    plans: [],
    shopping: []
};

export let state = structuredClone(defaultState);
let currentUser = null;
let unsubscribeSnapshot = null;

// Округлення до 2 знаків після коми для точних розрахунків із копійками
export function roundMoney(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

export function loginUser(email, password) {
    return signInWithEmailAndPassword(auth, email, password);
}

export function logoutUser() {
    return signOut(auth);
}

export async function saveState() {
    if (!currentUser) return;
    try {
        await setDoc(doc(db, 'users', currentUser.uid), state);
    } catch (err) {
        console.error('Помилка збереження в хмару:', err);
    }
}

export function initCloudSync(onAuthChange, onDataChange) {
    onAuthStateChanged(auth, (user) => {
        currentUser = user;

        if (unsubscribeSnapshot) {
            unsubscribeSnapshot();
            unsubscribeSnapshot = null;
        }

        if (!user) {
            Object.assign(state, structuredClone(defaultState));
            onAuthChange(null);
            return;
        }

        onAuthChange(user);

        const userDocRef = doc(db, 'users', user.uid);
        unsubscribeSnapshot = onSnapshot(userDocRef, (docSnap) => {
            if (docSnap.exists()) {
                Object.assign(state, structuredClone(defaultState), docSnap.data());
            } else {
                Object.assign(state, structuredClone(defaultState));
                saveState();
            }
            onDataChange();
        });
    });
}

export function calculateBalances(yearMonth) {
    let card = roundMoney(state.initialBalances.card);
    let cash = roundMoney(state.initialBalances.cash);
    let savings = roundMoney(state.initialBalances.savings);
    let monthIncome = 0;
    let monthExpense = 0;

    state.transactions.forEach(tx => {
        const isCurrentMonth = tx.date.startsWith(yearMonth);
        const amount = roundMoney(tx.amount);
        const extra = roundMoney(tx.extraCosts);

        if (tx.type === 'income') {
            const net = roundMoney(amount - extra);
            if (tx.wallet === 'card') card += net;
            if (tx.wallet === 'cash') cash += net;
            if (isCurrentMonth) {
                monthIncome += amount;
                monthExpense += extra;
            }
        } else if (tx.type === 'expense') {
            if (tx.wallet === 'card') card -= amount;
            if (tx.wallet === 'cash') cash -= amount;
            if (isCurrentMonth) monthExpense += amount;
        } else if (tx.type === 'transfer_to_savings') {
            if (tx.wallet === 'card') card -= amount;
            if (tx.wallet === 'cash') cash -= amount;
            savings += amount;
        } else if (tx.type === 'transfer_from_savings') {
            savings -= amount;
            if (tx.wallet === 'card') card += amount;
            if (tx.wallet === 'cash') cash += amount;
        } else if (tx.type === 'card_to_cash') {
            card -= amount;
            cash += amount;
        } else if (tx.type === 'cash_to_card') {
            cash -= amount;
            card += amount;
        }
    });

    // Враховуємо всі оплачені рахунки в загальному залишку, а у витратах місяця — лише за обраний місяць
    state.bills.forEach(bill => {
        if (bill.paidMonths && bill.paidMonths.length > 0) {
            const billAmount = roundMoney(bill.amount);
            const totalPaid = roundMoney(billAmount * bill.paidMonths.length);
            if (bill.wallet === 'cash') cash -= totalPaid;
            else card -= totalPaid;

            if (bill.paidMonths.includes(yearMonth)) {
                monthExpense += billAmount;
            }
        }
    });

    return {
        card: roundMoney(card),
        cash: roundMoney(cash),
        savings: roundMoney(savings),
        netProfit: roundMoney(monthIncome - monthExpense)
    };
}