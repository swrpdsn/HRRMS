'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import clsx from 'clsx';
import { ApiError, publicApi } from '@/lib/api';

type Lang = 'en' | 'hi';
type Form = Record<string, string>;
interface Info {
  firstName: string;
  company: string;
  mobileEnding: string;
  status: string;
  delivery: 'manual' | 'msg91' | 'whatsapp';
  returnedNote: string | null;
}
interface Doc {
  id: string;
  kind: string;
  fileName: string;
  sizeBytes: number;
}

// ---------------------------------------------------------------- words

const T = {
  en: {
    hello: (n: string, c: string) => `Hello ${n}, welcome to ${c}`,
    intro: 'Fill in your joining details and upload your documents. It takes about 10 minutes. Keep your Aadhaar, bank passbook and a photo ready.',
    codeManual: 'Enter the 6-digit code HR sent you on WhatsApp.',
    codeSms: (e: string) => `We will send a 6-digit code to your mobile ending ${e}.`,
    sendCode: 'Send code',
    code: 'Code',
    open: 'Open my form',
    returned: 'HR sent your form back:',
    steps: ['About you', 'Address', 'ID', 'Bank', 'Documents'],
    next: 'Save and continue',
    back: 'Back',
    submit: 'Submit to HR',
    saving: 'Saving…',
    done: 'Submitted. HR will check your details and call you. You can close this page.',
    fix: 'Please fix the marked fields.',
    required: 'required',
    saved: 'saved',
    endingWith: (x: string) => `Saved, ending ${x}. Type again only to change it.`,
    sameAddress: 'Same as current address',
    upload: 'Upload',
    replace: 'Replace',
    remove: 'Remove',
    uploading: 'Uploading…',
    maskedTip: 'Tip: a masked Aadhaar (from the UIDAI website) is safer and is accepted.',
    missingDocs: 'Upload these first:',
    f: {
      fullName: 'Full name (as on Aadhaar)', fatherName: "Father's name", dateOfBirth: 'Date of birth', gender: 'Gender',
      email: 'Email (optional)', altMobile: 'Another mobile number (optional)', qualification: 'Highest education (optional)',
      currentAddress: 'Current address', permanentAddress: 'Permanent address', emergencyName: 'Emergency contact name',
      emergencyRelation: 'Relation', emergencyMobile: 'Emergency contact mobile', aadhaarNumber: 'Aadhaar number',
      pan: 'PAN (optional)', uan: 'UAN, if you had PF before (optional)', esicNumber: 'ESIC number, if any (optional)',
      bankHolderName: 'Account holder name', bankName: 'Bank name', ifsc: 'IFSC code', accountNumber: 'Account number',
      accountNumberConfirm: 'Account number again',
    } as Record<string, string>,
    genders: { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other' } as Record<string, string>,
    docs: {
      PHOTO: 'Your photo', AADHAAR_FRONT: 'Aadhaar — front', AADHAAR_BACK: 'Aadhaar — back', PAN: 'PAN card',
      BANK_PROOF: 'Bank passbook or cancelled cheque', EDUCATION: 'Education certificate', OTHER: 'Anything else',
    } as Record<string, string>,
  },
  hi: {
    hello: (n: string, c: string) => `नमस्ते ${n}, ${c} में आपका स्वागत है`,
    intro: 'अपनी जॉइनिंग की जानकारी भरें और डॉक्यूमेंट अपलोड करें। लगभग 10 मिनट लगेंगे। आधार, बैंक पासबुक और अपनी फोटो पास रखें।',
    codeManual: 'HR ने WhatsApp पर जो 6 अंकों का कोड भेजा है, वह डालें।',
    codeSms: (e: string) => `आपके मोबाइल (आखिरी अंक ${e}) पर 6 अंकों का कोड भेजा जाएगा।`,
    sendCode: 'कोड भेजें',
    code: 'कोड',
    open: 'फॉर्म खोलें',
    returned: 'HR ने आपका फॉर्म वापस भेजा है:',
    steps: ['आपके बारे में', 'पता', 'पहचान', 'बैंक', 'डॉक्यूमेंट'],
    next: 'सेव करें और आगे बढ़ें',
    back: 'पीछे',
    submit: 'HR को भेजें',
    saving: 'सेव हो रहा है…',
    done: 'फॉर्म भेज दिया गया। HR आपकी जानकारी जांच कर आपको कॉल करेगा। आप यह पेज बंद कर सकते हैं।',
    fix: 'लाल निशान वाली जानकारी ठीक करें।',
    required: 'ज़रूरी',
    saved: 'सेव है',
    endingWith: (x: string) => `सेव है, आखिरी अंक ${x}। बदलना हो तभी दोबारा लिखें।`,
    sameAddress: 'मौजूदा पते जैसा ही',
    upload: 'अपलोड करें',
    replace: 'बदलें',
    remove: 'हटाएं',
    uploading: 'अपलोड हो रहा है…',
    maskedTip: 'सलाह: UIDAI वेबसाइट से मास्क्ड आधार डाउनलोड करके देना ज़्यादा सुरक्षित है, वह भी चलेगा।',
    missingDocs: 'पहले ये अपलोड करें:',
    f: {
      fullName: 'पूरा नाम (आधार के अनुसार)', fatherName: 'पिता का नाम', dateOfBirth: 'जन्म तारीख', gender: 'लिंग',
      email: 'ईमेल (ज़रूरी नहीं)', altMobile: 'दूसरा मोबाइल नंबर (ज़रूरी नहीं)', qualification: 'सबसे ऊँची पढ़ाई (ज़रूरी नहीं)',
      currentAddress: 'मौजूदा पता', permanentAddress: 'स्थायी पता', emergencyName: 'इमरजेंसी में किसे फोन करें — नाम',
      emergencyRelation: 'रिश्ता', emergencyMobile: 'इमरजेंसी मोबाइल नंबर', aadhaarNumber: 'आधार नंबर',
      pan: 'PAN (ज़रूरी नहीं)', uan: 'UAN, अगर पहले PF कटा हो (ज़रूरी नहीं)', esicNumber: 'ESIC नंबर, अगर हो (ज़रूरी नहीं)',
      bankHolderName: 'खाताधारक का नाम', bankName: 'बैंक का नाम', ifsc: 'IFSC कोड', accountNumber: 'खाता नंबर',
      accountNumberConfirm: 'खाता नंबर दोबारा',
    } as Record<string, string>,
    genders: { MALE: 'पुरुष', FEMALE: 'महिला', OTHER: 'अन्य' } as Record<string, string>,
    docs: {
      PHOTO: 'आपकी फोटो', AADHAAR_FRONT: 'आधार — आगे', AADHAAR_BACK: 'आधार — पीछे', PAN: 'PAN कार्ड',
      BANK_PROOF: 'बैंक पासबुक या कैंसल चेक', EDUCATION: 'पढ़ाई का सर्टिफिकेट', OTHER: 'कुछ और',
    } as Record<string, string>,
  },
};

/** The API's field messages, in Hindi. */
const HI_ERRORS: Record<string, string> = {
  Required: 'ज़रूरी है',
  'Not a date': 'तारीख सही नहीं',
  'Must be 18 or older': 'उम्र 18 साल या ज़्यादा होनी चाहिए',
  'Check the year': 'साल जांचें',
  'Pick one': 'एक चुनें',
  'Not a mobile number': 'मोबाइल नंबर सही नहीं',
  'Not an email address': 'ईमेल सही नहीं',
  'Not a valid Aadhaar number — check the digits': 'आधार नंबर सही नहीं — अंक दोबारा जांचें',
  'PAN looks like ABCDE1234F': 'PAN ऐसा होता है: ABCDE1234F',
  'UAN is 12 digits': 'UAN 12 अंकों का होता है',
  'ESIC number is 10 to 17 digits': 'ESIC नंबर 10 से 17 अंकों का होता है',
  'IFSC looks like SBIN0001234': 'IFSC ऐसा होता है: SBIN0001234',
  'Account number is 9 to 18 digits': 'खाता नंबर 9 से 18 अंकों का होता है',
  'The two account numbers do not match': 'दोनों खाता नंबर एक जैसे नहीं हैं',
};

const STEPS: string[][] = [
  ['fullName', 'fatherName', 'dateOfBirth', 'gender', 'email', 'altMobile', 'qualification'],
  ['currentAddress', 'permanentAddress', 'emergencyName', 'emergencyRelation', 'emergencyMobile'],
  ['aadhaarNumber', 'pan', 'uan', 'esicNumber'],
  ['bankHolderName', 'bankName', 'ifsc', 'accountNumber', 'accountNumberConfirm'],
];
const REQUIRED = new Set([
  'fullName', 'fatherName', 'dateOfBirth', 'gender', 'currentAddress', 'permanentAddress',
  'emergencyName', 'emergencyMobile', 'aadhaarNumber', 'bankHolderName', 'ifsc', 'accountNumber', 'accountNumberConfirm',
]);
const DOC_KINDS = ['PHOTO', 'AADHAAR_FRONT', 'AADHAAR_BACK', 'BANK_PROOF', 'PAN', 'EDUCATION', 'OTHER'];
const REQUIRED_DOCS = new Set(['PHOTO', 'AADHAAR_FRONT', 'AADHAAR_BACK', 'BANK_PROOF']);
const NUMERIC = new Set(['altMobile', 'emergencyMobile', 'aadhaarNumber', 'uan', 'esicNumber', 'accountNumber', 'accountNumberConfirm']);
const UPPER = new Set(['pan', 'ifsc']);

// ---------------------------------------------------------------- files

/** Shrinks a phone photo to fit the upload limit; PDFs pass through. */
async function prepare(file: File): Promise<string> {
  const asDataUrl = (blob: Blob) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(new Error('read'));
      r.readAsDataURL(blob);
    });
  if (!file.type.startsWith('image/')) return asDataUrl(file);
  const img = await createImageBitmap(file);
  for (const [max, q] of [[1800, 0.82], [1400, 0.75], [1100, 0.7]] as const) {
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size < 1_200_000) return asDataUrl(blob);
  }
  throw new Error('too-big');
}

// ---------------------------------------------------------------- page

export default function JoinPage() {
  const { token } = useParams<{ token: string }>();
  const [lang, setLang] = useState<Lang>('hi');
  const t = T[lang];
  const [info, setInfo] = useState<Info | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [session, setSession] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [form, setForm] = useState<Form>({});
  const [docs, setDocs] = useState<Doc[]>([]);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sameAddress, setSameAddress] = useState(false);
  const [done, setDone] = useState(false);
  const go = (n: number) => {
    setMessage(null);
    setStep(n);
  };

  const key = `join.${token}`;
  const headers = useCallback(() => ({ 'x-join-session': session ?? '' }), [session]);

  useEffect(() => {
    publicApi<Info>(`/public/join/${token}`)
      .then((i) => {
        setInfo(i);
        if (i.status === 'SUBMITTED') setDone(true);
        const s = sessionStorage.getItem(key);
        if (s) setSession(s);
      })
      .catch((e: Error) => setFatal(e.message));
  }, [token, key]);

  const loadForm = useCallback(async () => {
    if (!session) return;
    try {
      const r = await publicApi<{ form: Form; documents: Doc[] }>(`/public/join/${token}/form`, { headers: headers() });
      setForm(Object.fromEntries(Object.entries(r.form).filter(([, v]) => typeof v === 'string')) as Form);
      setDocs(r.documents);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        sessionStorage.removeItem(key);
        setSession(null);
      }
    }
  }, [session, token, headers, key]);
  useEffect(() => {
    void loadForm();
  }, [loadForm]);

  const verify = async () => {
    setMessage(null);
    setBusy('verify');
    try {
      const r = await publicApi<{ session: string }>(`/public/join/${token}/verify`, {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      sessionStorage.setItem(key, r.session);
      setSession(r.session);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const sendCode = async () => {
    setMessage(null);
    setBusy('send');
    try {
      await publicApi(`/public/join/${token}/code`, { method: 'POST' });
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = async (): Promise<boolean> => {
    setBusy('save');
    setErrors({});
    setMessage(null);
    const fields = STEPS[step] ?? [];
    const payload: Form = {};
    for (const f of fields) if (form[f] !== undefined) payload[f] = form[f];
    if (step === 1 && sameAddress) payload.permanentAddress = form.currentAddress ?? '';
    try {
      await publicApi(`/public/join/${token}/form`, {
        method: 'PUT',
        headers: headers(),
        body: JSON.stringify({ form: payload }),
      });
      // Raw numbers are not kept on screen once saved.
      if (step === 2 && form.aadhaarNumber) {
        setForm((x) => ({ ...x, aadhaarLast4: form.aadhaarNumber.replace(/\D/g, '').slice(-4), aadhaarNumber: '' }));
      }
      if (step === 3 && form.accountNumber) {
        setForm((x) => ({ ...x, accountLast4: form.accountNumber.replace(/\s/g, '').slice(-4), accountNumber: '', accountNumberConfirm: '' }));
      }
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.details.errors) {
        setErrors(e.details.errors);
        setMessage(t.fix);
      } else setMessage((e as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const upload = async (kind: string, file: File) => {
    setBusy(kind);
    setMessage(null);
    try {
      const fileBase64 = await prepare(file);
      await publicApi(`/public/join/${token}/documents`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ kind, fileName: file.name, fileBase64 }),
      });
      await loadForm();
    } catch (e) {
      setMessage((e as Error).message === 'too-big' ? 'File too big' : (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const removeDoc = async (id: string) => {
    setBusy(id);
    try {
      await publicApi(`/public/join/${token}/documents/${id}`, { method: 'DELETE', headers: headers() });
      await loadForm();
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    setBusy('submit');
    setMessage(null);
    try {
      await publicApi(`/public/join/${token}/submit`, { method: 'POST', headers: headers() });
      sessionStorage.removeItem(key);
      setDone(true);
    } catch (e) {
      if (e instanceof ApiError) {
        const missing = e.details.missingDocs ?? [];
        const errs = e.details.errors ?? {};
        setErrors(errs);
        const firstBad = STEPS.findIndex((fs) => fs.some((f) => errs[f]));
        if (firstBad >= 0) setStep(firstBad);
        setMessage(missing.length ? `${t.missingDocs} ${missing.map((k) => t.docs[k]).join(', ')}` : t.fix);
      } else setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // ------------------------------------------------------------ render

  const shell = (children: React.ReactNode) => (
    <main className="mx-auto min-h-screen max-w-lg bg-ground px-4 py-6 text-ink">
      <div className="mb-4 flex justify-end gap-1 text-xs">
        {(['hi', 'en'] as Lang[]).map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => setLang(l)}
            className={clsx('rounded border px-2 py-1', lang === l ? 'border-ink bg-ink text-white' : 'border-line bg-surface')}
          >
            {l === 'hi' ? 'हिंदी' : 'English'}
          </button>
        ))}
      </div>
      {children}
    </main>
  );

  if (fatal) return shell(<p className="rounded border border-oxide/40 bg-surface p-4 text-sm text-oxide">{fatal}</p>);
  if (!info) return shell(<p className="text-sm text-muted">…</p>);
  if (done) return shell(<p className="rounded border border-deepsea/40 bg-surface p-5 text-base">{t.done}</p>);

  const header = (
    <header className="mb-5">
      <h1 className="text-lg font-semibold">{t.hello(info.firstName, info.company)}</h1>
      <p className="mt-1 text-sm text-muted">{t.intro}</p>
      {info.returnedNote ? (
        <p className="mt-3 rounded border border-oxide/40 bg-surface p-3 text-sm">
          <span className="font-medium text-oxide">{t.returned}</span> {info.returnedNote}
        </p>
      ) : null}
    </header>
  );
  const note = message ? <p className="my-3 rounded border border-oxide/40 bg-surface p-3 text-sm text-oxide">{message}</p> : null;

  if (!session) {
    return shell(
      <>
        {header}
        <section className="space-y-4 rounded border border-line bg-surface p-4">
          <p className="text-sm">{info.delivery === 'manual' ? t.codeManual : t.codeSms(info.mobileEnding)}</p>
          {info.delivery !== 'manual' ? (
            <button type="button" onClick={sendCode} disabled={busy === 'send'} className="w-full rounded border border-line py-2.5 text-sm font-medium">
              {t.sendCode}
            </button>
          ) : null}
          <label className="block">
            <span className="mb-1 block text-sm text-muted">{t.code}</span>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              className="w-full rounded border border-line px-3 py-3 text-center text-2xl tracking-[0.5em]"
            />
          </label>
          {note}
          <button
            type="button"
            onClick={verify}
            disabled={code.length !== 6 || busy === 'verify'}
            className="w-full rounded bg-ink py-3 text-base font-medium text-white disabled:opacity-50"
          >
            {t.open}
          </button>
        </section>
      </>,
    );
  }

  const input = (f: string) => {
    const savedEnding = f === 'aadhaarNumber' ? form.aadhaarLast4 : f === 'accountNumber' ? form.accountLast4 : undefined;
    const common = {
      id: f,
      value: form[f] ?? '',
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        let v = e.target.value;
        if (NUMERIC.has(f)) v = v.replace(/[^\d\s]/g, '');
        if (UPPER.has(f)) v = v.toUpperCase();
        setForm((x) => ({ ...x, [f]: v }));
      },
      className: clsx('w-full rounded border bg-surface px-3 py-2.5 text-base', errors[f] ? 'border-oxide' : 'border-line'),
    };
    return (
      <label key={f} className="block">
        <span className="mb-1 block text-sm">
          {t.f[f]} {REQUIRED.has(f) && !savedEnding ? <span className="text-oxide">*</span> : null}
        </span>
        {f === 'gender' ? (
          <select {...common}>
            <option value="" />
            {Object.entries(t.genders).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        ) : f === 'currentAddress' || f === 'permanentAddress' ? (
          <textarea {...common} rows={3} disabled={f === 'permanentAddress' && sameAddress} />
        ) : (
          <input
            {...common}
            type={f === 'dateOfBirth' ? 'date' : f === 'email' ? 'email' : 'text'}
            inputMode={NUMERIC.has(f) ? 'numeric' : undefined}
            autoComplete={f === 'accountNumber' || f === 'accountNumberConfirm' || f === 'aadhaarNumber' ? 'off' : undefined}
          />
        )}
        {savedEnding && !form[f] ? <span className="mt-1 block text-xs text-deepsea">{t.endingWith(savedEnding)}</span> : null}
        {errors[f] ? (
          <span className="mt-1 block text-xs text-oxide">{lang === 'hi' ? HI_ERRORS[errors[f]] ?? errors[f] : errors[f]}</span>
        ) : null}
        {f === 'currentAddress' ? (
          <span className="mt-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={sameAddress} onChange={(e) => setSameAddress(e.target.checked)} id="same" />
            <label htmlFor="same">{t.sameAddress}</label>
          </span>
        ) : null}
      </label>
    );
  };

  const isDocs = step === STEPS.length;
  return shell(
    <>
      {header}
      <ol className="mb-4 flex gap-1">
        {t.steps.map((label, i) => (
          <li key={label} className="flex-1">
            <button
              type="button"
              onClick={() => go(i)}
              className={clsx('w-full border-b-2 pb-1 text-left text-xs', i === step ? 'border-ink font-medium' : 'border-line text-muted')}
            >
              {i + 1}. {label}
            </button>
          </li>
        ))}
      </ol>

      <section className="space-y-4 rounded border border-line bg-surface p-4">
        {!isDocs ? (
          STEPS[step].map(input)
        ) : (
          <>
            <p className="text-xs text-muted">{t.maskedTip}</p>
            <ul className="divide-y divide-line">
              {DOC_KINDS.map((kind) => {
                const mine = docs.filter((d) => d.kind === kind);
                return (
                  <li key={kind} className="py-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-sm">
                        {t.docs[kind]} {REQUIRED_DOCS.has(kind) ? <span className="text-oxide">*</span> : null}
                      </span>
                      <label
                        className={clsx(
                          'shrink-0 cursor-pointer rounded border px-3 py-1.5 text-sm',
                          mine.length ? 'border-line' : 'border-ink bg-ink text-white',
                        )}
                      >
                        {busy === kind ? t.uploading : mine.length && kind !== 'EDUCATION' && kind !== 'OTHER' ? t.replace : t.upload}
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          className="hidden"
                          disabled={!!busy}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (file) void upload(kind, file);
                          }}
                        />
                      </label>
                    </div>
                    {mine.map((d) => (
                      <div key={d.id} className="mt-1 flex items-center justify-between text-xs text-deepsea">
                        <span className="truncate">✓ {d.fileName}</span>
                        <button type="button" className="text-muted underline" onClick={() => removeDoc(d.id)} disabled={!!busy}>
                          {t.remove}
                        </button>
                      </div>
                    ))}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {note}
        <div className="flex gap-3 pt-2">
          {step > 0 ? (
            <button type="button" onClick={() => go(step - 1)} className="rounded border border-line px-4 py-3 text-sm">
              {t.back}
            </button>
          ) : null}
          {!isDocs ? (
            <button
              type="button"
              disabled={!!busy}
              onClick={async () => {
                if (await save()) go(step + 1);
              }}
              className="flex-1 rounded bg-ink py-3 text-base font-medium text-white disabled:opacity-50"
            >
              {busy === 'save' ? t.saving : t.next}
            </button>
          ) : (
            <button
              type="button"
              disabled={!!busy}
              onClick={submit}
              className="flex-1 rounded bg-deepsea py-3 text-base font-medium text-white disabled:opacity-50"
            >
              {t.submit}
            </button>
          )}
        </div>
      </section>
    </>,
  );
}
