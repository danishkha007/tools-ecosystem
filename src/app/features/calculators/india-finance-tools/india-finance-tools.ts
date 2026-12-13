import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';

type FinanceToolId = 'emi-prepayment-calculator' | 'debt-free-date-calculator' | 'loan-comparison-calculator' | 'gst-calculator-india' | 'sip-calculator' | 'fd-calculator';
interface Debt { name: string; balance: number; rate: number; minimum: number; }
interface LoanOffer { amount: number; rate: number; years: number; fee: number; }
interface ScheduleRow { month: number; date: string; payment: number; interest: number; principal: number; balance: number; }
interface PayoffResult { date: string; interest: number; order: string[]; months: number; }

@Component({ selector: 'app-india-finance-tools', standalone: true, imports: [CommonModule, FormsModule], templateUrl: './india-finance-tools.html', styleUrl: './india-finance-tools.scss' })
export class IndiaFinanceToolsComponent implements OnInit {
  id: FinanceToolId = 'emi-prepayment-calculator';
  amount = 1000000; rate = 9; years = 20; startDate = new Date().toISOString().slice(0, 10);
  prepayment = 100000; prepaymentDate = new Date().toISOString().slice(0, 10); recurring = false; reduceTenure = true;
  debtExtra = 5000; debts: Debt[] = [{ name: 'Loan 1', balance: 100000, rate: 12, minimum: 5000 }, { name: 'Loan 2', balance: 50000, rate: 18, minimum: 2500 }];
  offers: LoanOffer[] = [{ amount: 1000000, rate: 9, years: 10, fee: 10000 }, { amount: 1000000, rate: 9.5, years: 10, fee: 5000 }];
  gstAmount = 10000; gstRate = 18; customGstRate = 18; gstMode: 'add' | 'remove' = 'add';
  sipMonthly = 10000; sipRate = 12; sipYears = 15;
  fdPrincipal = 100000; fdRate = 7; fdYears = 5; fdCompounding = 4;
  readonly rates = [5, 12, 18, 28];
  readonly money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
  schedule: ScheduleRow[] = []; beforeSchedule: ScheduleRow[] = []; afterSchedule: ScheduleRow[] = [];
  beforeInterest = 0; afterInterest = 0; savedInterest = 0; baselineMonths = 0; updatedMonths = 0;
  updatedEmi = 0;
  debtResults: { label: string; result: PayoffResult }[] = [];
  loanResults: { emi: number; interest: number; total: number }[] = [];
  gstNet = 0; gstTotal = 0; cgst = 0; sgst = 0;
  projection: { year: number; invested: number; value: number }[] = [];
  resultValue = 0; invested = 0; hasCalculated = false; validationError = '';

  constructor(private route: ActivatedRoute) {}
  ngOnInit(): void { this.id = this.route.snapshot.data['toolId'] as FinanceToolId; this.calculate(); }
  format(value: number): string { return this.money.format(Number.isFinite(value) ? value : 0); }
  get title(): string { return ({ 'emi-prepayment-calculator': 'EMI Prepayment Calculator', 'debt-free-date-calculator': 'Debt-Free Date Calculator', 'loan-comparison-calculator': 'Loan Comparison Calculator', 'gst-calculator-india': 'GST Calculator (India)', 'sip-calculator': 'SIP Calculator', 'fd-calculator': 'FD Calculator' } as Record<FinanceToolId, string>)[this.id]; }
  get gstPercent(): number { return this.gstRate === -1 ? this.customGstRate : this.gstRate; }
  get baseEmi(): number { return this.emi(this.amount, this.rate, Math.max(1, Math.round(this.years * 12))); }
  get maxBar(): number { return Math.max(1, ...this.projection.map(item => item.value)); }
  addDebt(): void { this.debts.push({ name: `Loan ${this.debts.length + 1}`, balance: 10000, rate: 12, minimum: 1000 }); }
  removeDebt(index: number): void { this.debts.splice(index, 1); }
  addOffer(): void { if (this.offers.length < 3) this.offers.push({ amount: this.offers[0]?.amount || 1000000, rate: 10, years: 10, fee: 0 }); }
  removeOffer(index: number): void { if (this.offers.length > 2) this.offers.splice(index, 1); }
  calculate(): void {
    this.validationError = ''; this.hasCalculated = true;
    if (this.id === 'emi-prepayment-calculator') this.calculatePrepayment();
    else if (this.id === 'debt-free-date-calculator') this.calculateDebt();
    else if (this.id === 'loan-comparison-calculator') this.calculateLoans();
    else if (this.id === 'gst-calculator-india') this.calculateGst();
    else if (this.id === 'sip-calculator') this.calculateSip();
    else this.calculateFd();
  }
  private emi(principal: number, annualRate: number, months: number): number {
    const r = annualRate / 1200;
    return r === 0 ? principal / months : principal * r * Math.pow(1 + r, months) / (Math.pow(1 + r, months) - 1);
  }
  private dateAt(start: string, month: number): string { const d = new Date(`${start}T00:00:00`); d.setMonth(d.getMonth() + month); return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }); }
  private buildSchedule(principal: number, months: number, start: string, extra: (month: number) => number = () => 0, fixedEmi?: number): ScheduleRow[] {
    let balance = principal; const rows: ScheduleRow[] = []; const base = fixedEmi || this.emi(principal, this.rate, months);
    for (let month = 1; month <= Math.min(months + 600, 1200) && balance > .5; month++) {
      const interest = balance * this.rate / 1200;
      const payment = Math.min(balance + interest, base + extra(month));
      const principalPaid = Math.max(0, payment - interest); balance = Math.max(0, balance - principalPaid);
      rows.push({ month, date: this.dateAt(start, month - 1), payment, interest, principal: principalPaid, balance });
    }
    return rows;
  }
  private calculatePrepayment(): void {
    if (this.amount <= 0 || this.years <= 0 || this.rate < 0 || this.prepayment < 0 || !this.startDate || !this.prepaymentDate || !Number.isFinite(Date.parse(this.startDate)) || !Number.isFinite(Date.parse(this.prepaymentDate))) return this.invalid('Enter a positive loan amount and tenure, valid dates, and non-negative rates and prepayment.');
    const months = Math.round(this.years * 12); this.beforeSchedule = this.buildSchedule(this.amount, months, this.startDate);
    const monthIndex = Math.max(1, Math.floor((new Date(this.prepaymentDate).getTime() - new Date(this.startDate).getTime()) / (30.4375 * 86400000)) + 1);
    const prepay = this.recurring ? (m: number) => m >= monthIndex ? this.prepayment : 0 : (m: number) => m === monthIndex ? this.prepayment : 0;
    const originalEmi = this.emi(this.amount, this.rate, months); let balance = this.amount; let afterInterest = 0; const rows: ScheduleRow[] = [];
    let currentEmi = originalEmi;
    for (let m = 1; m <= Math.min(months + 600, 1200) && balance > .5; m++) {
      const interest = balance * this.rate / 1200; afterInterest += interest;
      const lump = prepay(m);
      if (!this.reduceTenure && m === monthIndex) currentEmi = this.emi(Math.max(0, balance - lump), this.rate, Math.max(1, months - m + 1));
      const regular = this.reduceTenure ? originalEmi : currentEmi;
      const payment = Math.min(balance + interest, regular + lump); const principal = Math.max(0, payment - interest); balance = Math.max(0, balance - principal);
      rows.push({ month: m, date: this.dateAt(this.startDate, m - 1), payment, interest, principal, balance });
    }
    this.afterSchedule = rows; this.beforeInterest = this.beforeSchedule.reduce((s, r) => s + r.interest, 0); this.afterInterest = afterInterest;
    this.savedInterest = Math.max(0, this.beforeInterest - afterInterest); this.baselineMonths = this.beforeSchedule.length; this.updatedMonths = rows.length;
    this.updatedEmi = this.reduceTenure ? originalEmi : currentEmi;
    this.schedule = rows.slice(0, 24);
  }
  private calculateDebt(): void {
    if (!this.debts.length || this.debts.some(d => d.balance <= 0 || d.rate < 0 || d.minimum <= 0 || d.minimum <= d.balance * d.rate / 1200) || this.debtExtra < 0) return this.invalid('Add at least one debt. Each balance and minimum payment must be positive, and the minimum payment must exceed monthly interest. Rates and extra payment must be non-negative.');
    this.debtResults = [this.payoff('Avalanche', true), this.payoff('Snowball', false)];
  }
  private payoff(label: string, avalanche: boolean): { label: string; result: PayoffResult } {
    const balances = this.debts.map(d => d.balance); let interest = 0; let month = 0; const order: string[] = [];
    while (balances.some(v => v > .5) && month < 1200) {
      month++; let available = this.debtExtra;
      balances.forEach((b, i) => { if (b > .5) { const int = b * this.debts[i].rate / 1200; interest += int; balances[i] += int; const pay = Math.min(balances[i], this.debts[i].minimum); balances[i] -= pay; available += Math.max(0, this.debts[i].minimum - pay); } });
      balances.forEach((balance, i) => { if (balance <= .5 && !order.includes(this.debts[i].name)) order.push(this.debts[i].name); });
      const priority = this.debts.map((d, i) => ({ i, score: avalanche ? d.rate : -balances[i] })).sort((a, b) => b.score - a.score);
      for (const { i } of priority) { if (available <= 0 || balances[i] <= .5) continue; const pay = Math.min(available, balances[i]); balances[i] -= pay; available -= pay; if (balances[i] <= .5 && !order.includes(this.debts[i].name)) order.push(this.debts[i].name); }
    }
    const unfinished = balances.some(v => v > .5);
    const date = new Date(); date.setMonth(date.getMonth() + month);
    return { label, result: { date: unfinished ? 'Beyond 100 years' : date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }), interest, order, months: month } };
  }
  private calculateLoans(): void {
    if (this.offers.some(o => o.amount <= 0 || o.rate < 0 || o.years <= 0 || o.fee < 0)) return this.invalid('Check each offer: amount and tenure must be positive, rates and fees non-negative.');
    this.loanResults = this.offers.map(o => { const emi = this.emi(o.amount, o.rate, Math.round(o.years * 12)); const interest = emi * Math.round(o.years * 12) - o.amount; return { emi, interest, total: o.amount + interest + o.fee }; });
  }
  private calculateGst(): void {
    if (this.gstAmount < 0 || this.gstPercent < 0) return this.invalid('Enter a non-negative amount and GST rate.');
    if (this.gstMode === 'add') { this.gstNet = this.gstAmount; this.gstTotal = this.gstAmount * this.gstPercent / 100; this.resultValue = this.gstAmount + this.gstTotal; }
    else { this.resultValue = this.gstAmount / (1 + this.gstPercent / 100); this.gstNet = this.resultValue; this.gstTotal = this.gstAmount - this.resultValue; }
    this.cgst = this.gstTotal / 2; this.sgst = this.gstTotal / 2;
  }
  private calculateSip(): void {
    if (this.sipMonthly <= 0 || this.sipRate < 0 || this.sipYears <= 0 || this.sipYears > 100) return this.invalid('Enter a positive monthly investment and duration, and a non-negative annual return.');
    const monthlyRate = this.sipRate / 1200; let value = 0; this.projection = []; this.invested = 0;
    for (let y = 1; y <= this.sipYears; y++) { for (let m = 0; m < 12; m++) { value = (value + this.sipMonthly) * (1 + monthlyRate); this.invested += this.sipMonthly; } this.projection.push({ year: y, invested: this.invested, value }); }
    this.resultValue = value;
  }
  private calculateFd(): void {
    if (this.fdPrincipal <= 0 || this.fdRate < 0 || this.fdYears <= 0 || this.fdYears > 100 || this.fdCompounding <= 0) return this.invalid('Enter a positive principal and duration, and valid non-negative rate and compounding frequency.');
    this.projection = []; for (let y = 1; y <= this.fdYears; y++) this.projection.push({ year: y, invested: this.fdPrincipal, value: this.fdPrincipal * Math.pow(1 + this.fdRate / 100 / this.fdCompounding, this.fdCompounding * y) });
    this.invested = this.fdPrincipal; this.resultValue = this.projection[this.projection.length - 1]?.value || 0;
  }
  private invalid(message: string): void { this.validationError = message; this.hasCalculated = false; }
}
