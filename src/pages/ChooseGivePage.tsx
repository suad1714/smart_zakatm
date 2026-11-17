import { CheckCircle2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { SafeImage } from '../components/SafeImage';

export function ChooseGivePage() {
  const { t, navigate } = useApp();

  const cards = [
    {
      tag: t.chooseGive.card1Tag,
      title: t.chooseGive.card1Title,
      desc: t.chooseGive.card1Desc,
      btn: t.chooseGive.card1Btn,
      image: '/src/assets/images/give_zakat_coins_1794931513231.jpg',
      alt: 'Gold and silver coins on travertine representing obligatory Zakat calculation',
      path: '/calculator',
    },
    {
      tag: t.chooseGive.card2Tag,
      title: t.chooseGive.card2Title,
      desc: t.chooseGive.card2Desc,
      btn: t.chooseGive.card2Btn,
      image: '/src/assets/images/campaign_medical_relief_1794931513564.jpg',
      alt: 'Medical relief supplies and medicine kits for verified partner campaigns',
      path: '/donate/campaigns',
    },
    {
      tag: t.chooseGive.card3Tag,
      title: t.chooseGive.card3Title,
      desc: t.chooseGive.card3Desc,
      btn: t.chooseGive.card3Btn,
      image: '/src/assets/images/case_hospital_care_1794931514065.jpg',
      alt: 'Doctor reviewing a patient bill beside medical monitoring equipment',
      path: '/cases',
    },
  ];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-[#1D2B24]">{t.chooseGive.title}</h1>
        <p className="text-sm text-[#5C6B62] mt-1">{t.chooseGive.subtitle}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {cards.map((card) => (
          <div
            key={card.title}
            className="bg-white border border-[#E6E2D8] rounded-2xl p-5 flex flex-col justify-between space-y-5"
          >
            <div className="space-y-4">
              <div className="rounded-xl overflow-hidden border border-[#EFECE4] h-44">
                <SafeImage src={card.image} alt={card.alt} className="w-full h-full object-cover" />
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wider text-[#2F5241]">
                  {card.tag}
                </p>
                <h2 className="text-xl font-bold text-[#1D2B24]">{card.title}</h2>
                <p className="text-sm text-[#5C6B62] leading-relaxed">{card.desc}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigate(card.path)}
              className="w-full py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] transition-colors cursor-pointer"
            >
              {card.btn}
            </button>
          </div>
        ))}
      </div>

      <div className="bg-[#EAF0EC] border border-[#DCE5DE] rounded-2xl p-6 sm:p-8 space-y-5">
        <h2 className="text-base font-semibold text-[#1D2B24]">{t.chooseGive.trustTitle}</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            { title: t.chooseGive.trust1Title, desc: t.chooseGive.trust1Desc },
            { title: t.chooseGive.trust2Title, desc: t.chooseGive.trust2Desc },
            { title: t.chooseGive.trust3Title, desc: t.chooseGive.trust3Desc },
          ].map((item) => (
            <div key={item.title} className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-[#2F5241] shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-[#1D2B24]">{item.title}</p>
                <p className="text-xs text-[#55645C] mt-0.5">{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
