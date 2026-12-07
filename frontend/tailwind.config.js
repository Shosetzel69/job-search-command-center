/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors:{ink:{DEFAULT:'#0B1220',900:'#0F172A',800:'#111A2E',700:'#16213A'},line:{DEFAULT:'#1E293B',strong:'#334155',stronger:'#475569'},text:{DEFAULT:'#F1F5F9',2:'#E2E8F0',3:'#CBD5E1',muted:'#94A3B8'},signal:{DEFAULT:'#3B82F6',400:'#60A5FA',300:'#93C5FD',900:'#1E3A8A',950:'#0C2A4A'},pick:{DEFAULT:'#FACC15',ink:'#422006'},ok:{fg:'#86EFAC',bg:'#052E1B',dot:'#22C55E'},warn:{fg:'#FCD34D',bg:'#3B2A06',dot:'#F59E0B'},err:{fg:'#FCA5A5',bg:'#3F1D1D'}},
      borderRadius:{chip:'999px',btn:'12px',card:'16px',cardlg:'20px',sheet:'24px'},
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['Space Grotesk', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
