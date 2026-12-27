use chromiumoxide::Browser;
use futures::StreamExt;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let (browser, mut handler) = Browser::connect("http://127.0.0.1:9222").await?;
    tokio::spawn(async move { while handler.next().await.is_some() {} });

    let page = browser.new_page("https://example.com").await?;
    println!("{}", page.get_title().await?.unwrap_or_default());
    page.close().await?;
    Ok(()) // Only disconnects. "tabkoala serve" keeps the browser open.
}
