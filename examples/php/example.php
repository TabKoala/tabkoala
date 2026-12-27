<?php
// composer require chrome-php/chrome
require __DIR__ . "/vendor/autoload.php";

$version = json_decode(file_get_contents("http://127.0.0.1:9222/json/version"));
$browser = HeadlessChromium\BrowserFactory::connectToBrowser($version->webSocketDebuggerUrl);
$page = $browser->createPage();
$page->navigate("https://example.com")->waitForNavigation();
echo $page->evaluate("document.title")->getReturnValue(), "\n";
$page->close();
$browser->getConnection()->disconnect(); // $browser->close() would close the browser for every program.
