import {empty, escape as e, ink, nameOf, pct, svg, ticker, when} from './format.js';

function relatedHoldings(story, byTicker, date) {
  const headline=' '+(story.headline||'').toLowerCase()+' ';
  const rows=Array.from(byTicker.values()).filter(row=>{
    const symbol=ticker(row), name=nameOf(row).replace(/\s+(?:inc\.?|corp\.?|corporation|holdings|plc|ltd\.?).*$/i,'').trim().toLowerCase();
    return (story.symbols||[]).includes(symbol) || (name.length>=4 && headline.replace(/[^a-z0-9]+/g,' ').includes(' '+name+' ')) || headline.includes('$'+symbol.toLowerCase()+' ');
  });
  if (!rows.length) return '';
  return '<div class="news-related"><span>In this portfolio</span>' + rows.map(row => {
    const hasMove = Number.isFinite(row.move) && row.positions.every(p => p.quoteDate === date);
    return '<button type="button" data-security="' + e(row.isin) + '" aria-label="Open ' + e(nameOf(row)) + '">' +
      e(ticker(row)) + (hasMove ? ' <b class="' + ink(row.move) + '">' + pct(row.move, 2, true) + '</b>' : '') + '</button>';
  }).join('') + '</div>';
}

function newsStory(story, byTicker, date) {
  const link = '<a href="' + e(story.url) + '" target="_blank" rel="noopener noreferrer">' +
    e(story.headline) + ' ' + svg('ArrowUpRight', 15) + '</a>';
  const published = story.date || date;
  const contents = '<div class="news-copy"><span class="news-topic">' + e(story.topic) + '</span>' +
    '<h3>' + link + '</h3><p>' + e(story.summary) + '</p><small class="news-byline">' + e(story.source) +
    ' · <time datetime="' + e(published) + '">' + when(published) + '</time></small>' +
    relatedHoldings(story, byTicker, date) + '</div>';
  const figure = story.figure;
  if (!figure) return '<article class="news-story">' + contents + '</article>';
  return '<article class="news-lead">' + contents + '<div class="news-figure"><span>' + e(figure.label) +
    '</span><strong>' + e(figure.value) + '</strong><small>' + e(figure.detail) + '</small></div></article>';
}

export function sessionNews(model) {
  const stories = model.marketSession?.date === model.date ? model.marketSession.stories ?? [] : [];
  const header = '<header class="card-head"><div><h2 id="session-news-heading">News &amp; reporting</h2>' +
    '<p>' + when(model.date) + ' · ' + stories.length + (stories.length === 1 ? ' source' : ' reports') + '</p></div></header>';
  const section = '<section id="session-news" tabindex="-1" class="ss-section card session-news" aria-labelledby="session-news-heading">' + header;
  if (!stories.length) return section + empty('No reporting saved for this session', 'Refresh market data to retrieve published US market reporting for this session.') + '</section>';
  const byTicker = new Map(model.equity.map(row => [ticker(row), row]));
  const renderStory = story => newsStory(story, byTicker, model.date);
  const primary = stories.slice(1, 5);
  const more = stories.slice(5);
  return section + renderStory(stories[0]) + '<div class="news-grid">' + primary.map(renderStory).join('') + '</div>' +
    (more.length ? '<details class="news-more"><summary>More reporting <span>(' + more.length + ')</span></summary>' +
      '<div class="news-grid">' + more.map(renderStory).join('') + '</div></details>' : '') + '</section>';
}
