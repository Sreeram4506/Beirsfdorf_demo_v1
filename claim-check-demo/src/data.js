// Fictional demo registry. Claims c1-c3 and their study numbers come from the
// example CSD; everything else, including all study content, is invented.
(function (root) {
  const registry = {
    products: [
      { id: 'p1', name: 'Imaginary Body Wash', nart: '111111111111', discontinued: false },
      { id: 'p2', name: 'Imaginary Body Lotion', nart: '222222222222', discontinued: true },
    ],
    claims: [
      { id: 'c1', productId: 'p1', text: 'It gives me beautiful skin', placement: 'General' },
      { id: 'c2', productId: 'p1', text: 'Great for all skin types', placement: 'General' },
      { id: 'c3', productId: 'p1', text: 'Leaves Skin Radiant', placement: 'General' },
      { id: 'c4', productId: 'p1', text: 'Gentle on sensitive skin', placement: 'Front of bottle' },
      { id: 'c5', productId: 'p1', text: 'Dermatologist tested', placement: 'Back of bottle' },
      { id: 'c6', productId: 'p1', text: '48-hour moisture', placement: 'Amazon' },
      { id: 'c7', productId: 'p2', text: 'Leaves skin radiant', placement: 'Front of bottle' },
      { id: 'c8', productId: 'p2', text: 'Softens dry skin', placement: 'Back of bottle' },
    ],
    studies: [
      { id: '0126', title: 'Consumer perception study', design: '4-week home use, 110 women, self-assessment', productIds: ['p1'], final: true, qaChecked: true },
      { id: '1024', title: 'Tolerability across skin types', design: '2-week use, 60 adults, dermatologist grading', productIds: ['p1'], final: true, qaChecked: true },
      { id: '0111', title: 'Skin radiance study', design: '4-week use, 45 adults, expert visual grading', productIds: ['p1'], final: true, qaChecked: true },
      { id: '0325', title: 'Dermatologist-supervised use test', design: '3-week use, 50 adults', productIds: ['p1'], final: false, qaChecked: false },
      { id: '0917', title: 'Dry skin softness study', design: '2-week use, 40 adults with dry skin', productIds: ['p2'], final: true, qaChecked: true },
    ],
    links: [
      { claimId: 'c1', studyId: '0126', approved: true, coverage: 'full', section: 'Section 5.2, Self-assessment', passage: 'After four weeks, 87% of participants agreed with the statement “It gives me beautiful skin.”' },
      { claimId: 'c2', studyId: '1024', approved: true, coverage: 'partial', gap: 'No participants with sensitive skin were enrolled, so “all skin types” is broader than the evidence.', section: 'Section 4.1, Study population', passage: 'Participants had normal, dry, oily or combination skin. The product was well tolerated in all four groups.' },
      { claimId: 'c3', studyId: '0111', approved: true, coverage: 'full', section: 'Section 6.1, Expert grading', passage: 'Mean radiance scores were significantly higher than baseline at week 4 (p < 0.05).' },
      { claimId: 'c4', studyId: '1024', approved: false, coverage: 'partial', gap: 'No participants with sensitive skin were enrolled.', section: 'Section 6.3, Tolerability', passage: 'No irritation was observed by the dermatologist at any visit.' },
      { claimId: 'c5', studyId: '0325', approved: true, coverage: 'full', section: 'Draft section 3, Procedures', passage: 'Use of the product was supervised and assessed by a board-certified dermatologist.' },
      { claimId: 'c7', studyId: '0111', approved: true, coverage: 'full', section: 'Section 6.1, Expert grading', passage: 'Mean radiance scores were significantly higher than baseline at week 4 (p < 0.05).' },
      { claimId: 'c8', studyId: '0917', approved: true, coverage: 'full', section: 'Section 5.1, Softness', passage: 'Skin softness improved significantly from baseline at week 2 (p < 0.05).' },
    ],
  };
  if (typeof module !== 'undefined') module.exports = registry;
  else root.CrepoRegistry = registry;
})(globalThis);
