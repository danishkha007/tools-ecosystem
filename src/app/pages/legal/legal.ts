import { Component, Inject, OnInit } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { Meta, Title } from '@angular/platform-browser';

type LegalPage = 'privacy-policy' | 'terms-of-service' | 'cookie-policy';

@Component({ selector: 'app-legal-page', standalone: true, templateUrl: './legal.html', styleUrl: './legal.scss' })
export class LegalPageComponent implements OnInit {
  readonly lastUpdated = 'December 5, 2026';
  readonly contactEmail = 'CONTACT_EMAIL_HERE';
  page: LegalPage = 'privacy-policy';

  constructor(private route: ActivatedRoute, private title: Title, private meta: Meta, @Inject(DOCUMENT) private document: Document) {}

  ngOnInit(): void {
    this.route.data.subscribe(({ page }) => {
      this.page = page as LegalPage;
      const labels: Record<LegalPage, string> = { 'privacy-policy': 'Privacy Policy', 'terms-of-service': 'Terms of Service', 'cookie-policy': 'Cookie Policy' };
      const label = labels[this.page];
      const url = `https://mytooltrove.com/${this.page}`;
      this.title.setTitle(`${label} | MyToolTrove`);
      this.meta.updateTag({ name: 'description', content: `${label} for MyToolTrove, including information about browser-based processing, advertising, cookies, and your rights.` });
      this.meta.updateTag({ property: 'og:title', content: `${label} | MyToolTrove` });
      this.meta.updateTag({ property: 'og:description', content: `${label} for MyToolTrove.` });
      this.meta.updateTag({ property: 'og:url', content: url });
      this.meta.updateTag({ property: 'og:type', content: 'website' });
      this.meta.updateTag({ property: 'og:site_name', content: 'MyToolTrove' });
      this.meta.updateTag({ property: 'og:image', content: 'https://mytooltrove.com/mytooltrove%20free%20online%20tools.jpg' });
      let canonical = this.document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
      if (!canonical) { canonical = this.document.createElement('link'); canonical.rel = 'canonical'; this.document.head.append(canonical); }
      canonical.href = url;
    });
  }
}
