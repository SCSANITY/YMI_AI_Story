export type FaqItem = {
  question: string
  answer: string
  bullets?: string[]
}

type FaqSection = {
  accentClassName: string
  title: string
  items: FaqItem[]
}

const featured = {
  storybook: {
    question: "What is a personalised children's storybook?",
    answer: "Our personalised children's books bring your child's name and likeness into beautifully illustrated adventures. Each custom storybook inspires imagination, self-discovery and inner growth, with your child at the heart of the story.",
  },
  voice: {
    question: "Can I record my own voice in a personalised storybook?",
    answer: "Our Signature Voice Version is a recordable hardcover audio storybook with built-in audio buttons. Narrate each page, record personal messages and save your recordings for a meaningful, screen-free reading experience.",
  },
  photo: {
    question: "How do I create a personalised book with a name and photo?",
    answer: "Simply choose a story, enter a name and upload a photo. We'll turn your loved one into a beautifully illustrated storybook character, with a personalised preview before you order.",
  },
  development: {
    question: "How do YMI Story books support children's emotional development?",
    answer: "Our stories encourage social and emotional learning through meaningful adventures and parent-child discussion questions, nurturing courage, kindness and self-awareness while creating special moments of connection.",
  },
  gifts: {
    question: "Are personalised storybooks good gifts for children and loved ones?",
    answer: "Our personalised storybooks make meaningful gifts for birthdays, Christmas and special occasions. Choose from digital PDF, hardcover and Signature Voice editions, with selected stories for children, friends, partners and family.",
  },
} satisfies Record<string, FaqItem>

export const featuredFaqs: FaqItem[] = [
  featured.storybook,
  featured.voice,
  featured.photo,
  featured.development,
  featured.gifts,
]

export const quickAnswers = [
  'Illustrations are inspired by your photos, not exact replicas.',
  'Personalised products cannot be refunded once production begins.',
  'We never use your or your child\'s data to train AI.',
]

export const faqSections: FaqSection[] = [
  {
    title: '1. About the Product',
    accentClassName: 'bg-emerald-400',

    items: [
      featured.storybook,
      featured.development,
      featured.gifts,
      {
        question: 'How does my child become the star of the story?',
        answer: 'Choose a story, enter your child’s name and upload a clear, front-facing photo. We use their name in the story and their photo to illustrate them as its main character.',
      },
      {
        question: 'How is this different from a regular book?',
        answer:
          'Unlike traditional books, YMI books are not mass-produced. Each order is individually generated and produced based on your input, making every book unique.',
      },
      {
        question: 'Will the character look exactly like my child?',
        answer:
          'Not exactly. Illustrations are inspired by your photos, rather than exact replicas. This artistic interpretation is part of the creative storytelling process.',
      },
      {
        question: 'Why does the result sometimes look different from what I expected?',
        answer:
          'YMI uses AI to generate visuals and story elements. Results may vary depending on your uploaded materials, including photo quality, lighting, and composition.',
      },
      {
        question: 'Can I see my personalised book before I order?',
        answer: 'Yes. After you personalise a story, you can preview sample pages with your child in the illustrations before choosing an edition and checking out.',
      },
    ],
  },
  {
    title: '2. Photos, Voice & Personalisation',
    accentClassName: 'bg-yellow-400',

    items: [
      featured.photo,
      {
        question: 'What type of photos should I upload?',
        answer: 'For best results, upload clear and well-lit photos. Front-facing photos generally work best, and higher-quality inputs lead to better results.',
        bullets: ['Use clear, well-lit photos.', 'Avoid blurry or low-resolution images.', 'Choose photos where the face is easy to see.'],
      },
      {
        question: 'How many photos can I upload?',
        answer: 'Choose one clear photo for each personalised book. You can change it before ordering.',
      },
      {
        question: 'What happens if I upload poor-quality photos?',
        answer:
          'Low-quality images may affect the final result. This is not considered a defect, because the output depends on the input provided.',
      },
      featured.voice,
      {
        question: 'Can my child hear the story in my voice?',
        answer: 'Yes. Choose the optional Signature Voice edition (Hardcover + Voice). After purchase, record or upload a short voice sample so we can create narration for your book.',
      },
      {
        question: 'Can I upload any voice recording?',
        answer:
          'You should only upload recordings that you have the right to use. You must not upload audio intended to impersonate another individual without their consent.',
      },
      {
        question: 'Can I use photos or voices of other people?',
        answer:
          'Only if you have proper authorization. By uploading any content, you confirm that you have the legal right to use it.',
      },
    ],
  },
  {
    title: '3. Orders, Changes & Production',
    accentClassName: 'bg-orange-400',

    items: [
      {
        question: 'What happens after I place an order?',
        answer: 'We prepare the files for your edition. Printed books also go through printing, packaging and shipping.',
        bullets: ['AI generation for story, images, and voice if applicable.', 'Content preparation.', 'Printing, packaging and shipping for physical editions.'],
      },
      {
        question: 'Can I change my order after placing it?',
        answer:
          'Changes are not guaranteed once production begins. Production typically starts shortly after checkout, so please review all details carefully before ordering.',
      },
      {
        question: 'Can I cancel my order?',
        answer: 'Orders cannot be canceled once they have entered production.',
      },
      {
        question: 'How long does production take?',
        answer: 'Production typically takes 3-7 business days, depending on workload and order complexity.',
      },
    ],
  },
  {
    title: '4. Shipping & Delivery',
    accentClassName: 'bg-sky-400',

    items: [
      {
        question: 'Do you ship internationally?',
        answer: 'Yes, we ship worldwide.',
      },
      {
        question: 'How long does delivery take?',
        answer: 'Total delivery time consists of processing time plus shipping time. Processing usually takes 3-7 business days, and shipping varies by location.',
        bullets: ['Hong Kong / Mainland China: 3-5 business days.', 'USA / Canada: 5-10 business days.', 'Europe: 5-12 business days.', 'Other Asia: 5-12 business days.'],
      },
      {
        question: 'Will I receive tracking information?',
        answer: 'Yes. Once your order is shipped, a tracking number will be provided via email.',
      },
      {
        question: 'Why is my order delayed?',
        answer:
          'Delays may occur due to customs clearance, courier delays, weather, or logistics issues. These factors are outside our control.',
      },
      {
        question: 'Do I need to pay customs or import fees?',
        answer:
          'Depending on your country, duties and taxes may apply. These charges are the responsibility of the recipient.',
      },
      {
        question: 'What if I entered the wrong shipping address?',
        answer:
          'Customers are responsible for ensuring address accuracy. We are not responsible for losses caused by incorrect or incomplete addresses.',
      },
    ],
  },
  {
    title: '5. Refunds, Returns & Issues',
    accentClassName: 'bg-rose-400',

    items: [
      {
        question: 'Can I request a refund?',
        answer:
          'Because each product is personalised, refunds are generally not available once production begins.',
      },
      {
        question: 'What situations are eligible for replacement or refund?',
        answer: 'We may offer a replacement or resolution in limited cases.',
        bullets: ['Defective product.', 'Incorrect personalisation caused by our error.', 'Damage during shipping.'],
      },
      {
        question: 'What is NOT considered a defect?',
        answer: 'The following are not considered defects.',
        bullets: ['Artistic differences in AI-generated content.', 'Minor variations in appearance or style.', 'Dissatisfaction based on personal preference.', 'Issues caused by low-quality input materials.'],
      },
      {
        question: 'How do I report a problem?',
        answer: 'Please contact us within 7 days of delivery, including photos or evidence of the issue.',
      },
    ],
  },
  {
    title: '6. AI & Technology',
    accentClassName: 'bg-violet-400',

    items: [
      {
        question: 'How does YMI use AI?',
        answer: 'We use AI to generate personalised stories, illustrations, and optional voice features.',
      },
      {
        question: 'Are the results always the same?',
        answer: 'No. AI-generated outputs may vary slightly between orders or over time.',
      },
      {
        question: 'Will the results improve if I upload better inputs?',
        answer: 'Yes. Better-quality photos and audio significantly improve results.',
      },
      {
        question: 'Do you use my data to train AI?',
        answer:
          'No. Your photos, voice recordings, and personal data are used only to create your personalised product. We do not use your or your child\'s data to train AI models, and your content is never reused for other users.',
      },
    ],
  },
  {
    title: '7. Privacy & Data Protection',
    accentClassName: 'bg-slate-500',

    items: [
      {
        question: 'How is my data used?',
        answer: 'Your data is used only to create and deliver your personalised product.',
      },
      {
        question: 'Do you use my data to train AI models?',
        answer: 'No. We do not use your or your child\'s data to train AI systems.',
      },
      {
        question: 'How long do you keep my data?',
        answer:
          'Uploaded materials are typically deleted within 60 days after order completion, unless required for legal or operational reasons.',
      },
      {
        question: 'Is my data secure?',
        answer: 'We apply reasonable technical and organizational safeguards to protect your data.',
      },
    ],
  },
  {
    title: '8. Children & Safety',
    accentClassName: 'bg-amber-700',

    items: [
      {
        question: 'Is this service suitable for children?',
        answer: 'Yes. Our products are designed for families and children.',
      },
      {
        question: 'Can children use the service directly?',
        answer: 'No. Orders must be placed by a parent or legal guardian.',
      },
      {
        question: 'What responsibility do parents have?',
        answer: 'By using our service, you confirm that you are the parent or guardian and have the right to upload the provided materials.',
      },
    ],
  },
  {
    title: '9. Legal & Usage',
    accentClassName: 'bg-gray-500',

    items: [
      {
        question: 'Who owns the uploaded content?',
        answer:
          'You retain ownership of your uploaded materials. You grant YMI a limited license to use them solely for fulfilling your order.',
      },
      {
        question: 'Can I use the generated content commercially?',
        answer: 'No. Generated content is for personal use only unless otherwise agreed.',
      },
      {
        question: 'What happens if I misuse the service?',
        answer: 'We reserve the right to reject or suspend service if content violates laws, rights, or safety standards.',
      },
    ],
  },
  {
    title: '10. Support',
    accentClassName: 'bg-pink-200',

    items: [
      {
        question: 'How can I contact you?',
        answer: 'If you have any questions or concerns, please contact us at admin@ymistory.com.',
      },
    ],
  },
]
