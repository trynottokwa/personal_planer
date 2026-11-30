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

// Ініціалізуємо зв'язок із твоїм проєктом Firebase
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

// Функції входу та виходу
export function loginUser(email, password) {
    return signInWithEmailAndPassword(auth, email, password);
}

export function logoutUser() {
    return signOut(auth);
}

// Збереження змін у хмарну базу Firestore
export async function saveState() {
    if (!currentUser) return;
    try {
        await setDoc(doc(db, 'users', currentUser.uid), state);
    } catch (err) {
        console.error('Помилка збереження в хмару:', err);
    }
}

// Слухач авторизації та живих оновлень бази
export function initCloudSync(onAuthChange, onDataChange) {
    onAuthStateChanged(auth, (user) => {
        currentUser = user;

        if (unsubscribeSnapshot) {
            unsubscribeSnapshot();
            unsubscribeSnapshot = null;
        }

        if (!user) {
            // Очищаємо дані з оперативної пам'яті при виході
            Object.assign(state, structuredClone(defaultState));
            onAuthChange(null);
            return;
        }

        onAuthChange(user);

        // Підписуємося на документ користувача в реальному часі
        const userDocRef = doc(db, 'users', user.uid);
        unsubscribeSnapshot = onSnapshot(userDocRef, (docSnap) => {
            if (docSnap.exists()) {
                Object.assign(state, structuredClone(defaultState), docSnap.data());
            } else {
                // Якщо це перший вхід — створюємо початковий документ у базі
                Object.assign(state, structuredClone(defaultState));
                saveState();
            }
            onDataChange();
        });
    });
}

export function calculateBalances(yearMonth) {
    let card = Number(state.initialBalances.card) || 0;
    let cash = Number(state.initialBalances.cash) || 0;
    let savings = Number(state.initialBalances.savings) || 0;
    let monthIncome = 0;
    let monthExpense = 0;

    state.transactions.forEach(tx => {
        const isCurrentMonth = tx.date.startsWith(yearMonth);

        if (tx.type === 'income') {
            const net = tx.amount - (tx.extraCosts || 0);
            if (tx.wallet === 'card') card += net;
            if (tx.wallet === 'cash') cash += net;
            if (isCurrentMonth) {
                monthIncome += tx.amount;
                monthExpense += (tx.extraCosts || 0);
            }
        } else if (tx.type === 'expense') {
            if (tx.wallet === 'card') card -= tx.amount;
            if (tx.wallet === 'cash') cash -= tx.amount;
            if (isCurrentMonth) monthExpense += tx.amount;
        } else if (tx.type === 'transfer_to_savings') {
            if (tx.wallet === 'card') card -= tx.amount;
            if (tx.wallet === 'cash') cash -= tx.amount;
            savings += tx.amount;
        }
    });

    state.bills.forEach(bill => {
        if (bill.paidMonths && bill.paidMonths.includes(yearMonth)) {
            if (bill.wallet === 'cash') cash -= bill.amount;
            else card -= bill.amount;
            monthExpense += bill.amount;
        }
    });

    return {
        card,
        cash,
        savings,
        netProfit: monthIncome - monthExpense
    };
}