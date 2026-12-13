export interface SeoData {
    name: string;
    description: string;
    app: Seo[];
    tools: Seo[];
    categories: Seo[];
    posts: Seo[];
}

export interface Seo {
    id: string;
    title: string;
    metaDescription: string;
    keywords: string[];
    tags?: string[];
    canonicalUrl: string;
    h1: string;
    h2: string;
}
