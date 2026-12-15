export interface ClientInlineDocument {
  id: string;
  name: string;
  content: string;
}

export const SAMPLE_HEALTH_DOCUMENTS: Array<{ name: string; content: string }> = [
  {
    name: 'Adult_Preventive_Cardiology_2018.txt',
    content: [
      'Preventive Cardiology Bulletin (2018 Edition).',
      'For primary prevention of cardiovascular disease in adults aged 50 to 59 years with elevated cardiovascular risk, daily low-dose aspirin of 81 mg is recommended to reduce nonfatal myocardial infarction.',
      'For general healthy adults, the maximum daily acetaminophen dose should not exceed 4000 mg per 24 hours.',
      'Routine annual vitamin D supplementation of 600 IU per day is adequate for bone health in adults aged 19 to 70 years.',
    ].join('\n\n'),
  },
  {
    name: 'Updated_Vascular_Guidance_2022.txt',
    content: [
      'Updated Vascular Preventive Task Force Guidance (2022).',
      'Initiating low-dose aspirin of 81 mg daily for primary prevention of cardiovascular disease in adults aged 60 years or older is not recommended because bleeding risk outweighs potential benefit.',
      'In patients with chronic liver disease or heavy alcohol use, daily acetaminophen intake should be limited to no more than 2000 mg per day to avoid hepatotoxicity.',
      'High-dose vitamin D supplementation above 4000 IU daily is not advised for general fracture prevention in community-dwelling adults.',
    ].join('\n\n'),
  },
  {
    name: 'Consumer_Pain_Relief_FAQ_2024.txt',
    content: [
      'Consumer Pain Relief Information Sheet (2024).',
      'Healthy adults may safely take up to 3000 mg of acetaminophen per day for mild headache relief, whereas 4000 mg daily is often cited as the upper ceiling only under clinician supervision.',
      'For adults aged 40 to 59 years with a 10 percent or greater 10-year cardiovascular risk, starting low-dose aspirin should be an individualized decision rather than a blanket recommendation.',
    ].join('\n\n'),
  },
];
